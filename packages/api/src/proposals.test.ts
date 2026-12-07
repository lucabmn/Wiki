import type { Auth } from "@octavo/auth";
import { createProposal } from "@octavo/core/proposals";
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { member, organization, space, user } from "@octavo/db/schema";
import { createRouterClient } from "@orpc/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { ApiContext } from "./context.ts";
import { router } from "./router.ts";

const ORG = "org_inbox";
let handle: DatabaseHandle;

const keyFor = (scopes: string[]) => ({
  referenceId: "u_mara",
  name: "Agent key",
  metadata: { organizationId: ORG, scopes },
});
const KEYS: Record<string, ReturnType<typeof keyFor>> = {
  oct_mara: keyFor(["wiki:read", "wiki:write"]),
  oct_notes: keyFor(["notes"]),
  oct_writeonly: keyFor(["wiki:write"]),
};

const auth = {
  api: {
    getSession: async ({ headers }: { headers: Headers }) => {
      const userId = headers.get("x-test-user");
      return userId ? { session: { userId, activeOrganizationId: ORG } } : null;
    },
    verifyApiKey: async ({ body }: { body: { key: string } }) =>
      KEYS[body.key] ? { valid: true, key: KEYS[body.key] } : { valid: false, key: null },
  },
} as unknown as Auth;

function client(headers: Record<string, string>) {
  return createRouterClient(router, {
    context: (): ApiContext => ({ db: handle.db, auth, headers: new Headers(headers), meta: {} }),
  });
}
const as = (userId: string) => client({ "x-test-user": userId });

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  const now = new Date();
  for (const [id, name] of [
    ["u_mara", "Mara"],
    ["u_ines", "Ines"],
  ] as const) {
    await db.insert(user).values({ id, name, email: `${id}@example.test` });
  }
  await db.insert(organization).values({ id: ORG, name: "Fernhill", slug: "fernhill", createdAt: now });
  await db.insert(member).values([
    { id: "m1", organizationId: ORG, userId: "u_mara", role: "owner", createdAt: now },
    { id: "m2", organizationId: ORG, userId: "u_ines", role: "editor", createdAt: now },
  ]);
  await db.insert(space).values({ id: "s_wiki", organizationId: ORG, name: "Handbook", slug: "handbook" });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("proposals API", () => {
  it("lists, counts, shows and approves the caller's proposals; API keys cannot approve", async () => {
    const proposal = await createProposal(handle.db, {
      organizationId: ORG,
      assigneeId: "u_mara",
      kind: "page.create",
      title: "New page: Glossary",
      payload: { spaceId: "s_wiki", title: "Glossary", markdown: "**Row**: one line of plants." },
      source: { type: "oauth", label: "Claude" },
    });
    const mara = as("u_mara");
    expect(await mara.proposals.count()).toEqual({ pending: 1 });
    expect(await as("u_ines").proposals.count()).toEqual({ pending: 0 });
    const [item] = await mara.proposals.list({ status: "pending" });
    expect(item?.sourceLabel).toBe("Claude");
    const detail = await mara.proposals.get({ id: proposal.id });
    expect(detail.preview.spaceName).toBe("Handbook");

    await expect(
      client({ authorization: "Bearer oct_mara" }).proposals.approve({ id: proposal.id }),
    ).rejects.toThrow(/browser/);
    await expect(as("u_ines").proposals.approve({ id: proposal.id })).rejects.toThrow(/not found/);

    const applied = await mara.proposals.approve({ id: proposal.id });
    expect(applied.status).toBe("applied");
    expect((await mara.proposals.list({ status: "done" })).map((p) => p.id)).toEqual([proposal.id]);
  });

  it("lets AI clients propose page changes; with approvals on, direct AI writes are refused", async () => {
    const mara = as("u_mara");
    const key = client({ authorization: "Bearer oct_mara" });
    await mara.workspace.update({ aiWriteEnabled: true });
    expect((await mara.workspace.get()).aiWriteReview).toBe(true);

    await expect(key.page.create({ spaceId: "s_wiki", title: "Direct", markdown: "x" })).rejects.toThrow(
      /approval/,
    );
    // AI denials keep the `reason` API clients already know (the switch that is off).
    await expect(
      key.page.create({ spaceId: "s_wiki", title: "Direct", markdown: "x" }),
    ).rejects.toMatchObject({ data: { reason: "reviewRequired" } });
    const proposal = await key.proposals.create({
      kind: "page.create",
      spaceId: "s_wiki",
      title: "Onboarding",
      markdown: "Welcome to **Fernhill**.",
      summary: "Mara asked for an onboarding page.",
    });
    expect(proposal).toMatchObject({
      status: "pending",
      sourceType: "api_key",
      title: 'New page "Onboarding"',
    });
    await expect(key.proposals.approve({ id: proposal.id })).rejects.toThrow(/browser/);
    const applied = await mara.proposals.approve({ id: proposal.id });
    expect(applied.status).toBe("applied");
    const pageId = String(applied.result?.pageId);

    const page = await key.page.get({ id: pageId });
    const edit = await key.proposals.create({
      kind: "page.edit",
      pageId,
      baseVersion: page.version,
      edit: { mode: "append", markdown: "Ask Ines about keys." },
    });
    expect(edit.title).toBe('Edit "Onboarding"');
    await expect(
      key.proposals.create({
        kind: "page.edit",
        pageId,
        markdown: "a",
        edit: { mode: "append", markdown: "b" },
      }),
    ).rejects.toThrow();

    await mara.workspace.update({ aiWriteReview: false });
    const direct = await key.page.create({ spaceId: "s_wiki", title: "Direct", markdown: "x" });
    expect(direct.title).toBe("Direct");

    await mara.workspace.update({ aiWriteEnabled: false });
    await expect(
      key.proposals.create({ kind: "page.create", spaceId: "s_wiki", title: "No", markdown: "x" }),
    ).rejects.toThrow();
  });

  it("serves the change feed with a cursor, filtered by what the caller can read", async () => {
    const mara = as("u_mara");
    const ines = as("u_ines");
    const start = (await ines.events.latest()).cursor;
    await handle.db
      .insert(space)
      .values({ id: "s_board", organizationId: ORG, name: "Board", slug: "board", defaultAccess: "none" });
    const secret = await mara.page.create({ spaceId: "s_board", title: "Salaries", markdown: "x" });
    const open = await mara.page.create({ spaceId: "s_wiki", title: "Holidays", markdown: "x" });

    const forMara = await mara.events.list({ after: start });
    expect(forMara.events.map((e) => e.pageId)).toEqual([secret.id, open.id]);
    const forInes = await ines.events.list({ after: start });
    expect(forInes.events.map((e) => [e.type, e.pageId])).toEqual([["page.created", open.id]]);
    expect(forInes.cursor).toBe(forMara.cursor);
    expect(forInes.events[0]?.pageUrl).toMatch(new RegExp(`/api/v1/pages/${open.id}$`));
    expect((await ines.events.list({ after: forInes.cursor })).events).toEqual([]);

    // Access to a space Ines cannot read changed: she gets a bare hint, without who did it.
    await mara.space.update({ id: "s_board", description: "Board only" });
    await mara.space.setMember({ id: "s_board", userId: "u_mara", role: "manager" });
    const hint = await ines.events.list({ after: forInes.cursor });
    expect(hint.events.map((e) => [e.type, e.spaceId, e.actor])).toEqual([
      ["space.access_changed", "s_board", { type: "hidden", label: "" }],
    ]);
    const full = await mara.events.list({ after: forInes.cursor });
    expect(full.events.map((e) => [e.type, e.actor.label])).toEqual([
      ["space.updated", "Mara"],
      ["space.access_changed", "Mara"],
    ]);

    await mara.page.trash({ id: open.id });
    const trashed = await ines.events.list({ after: hint.cursor, types: "page.trashed" });
    expect(trashed.events.map((e) => e.type)).toEqual(["page.trashed"]);
  });

  it("keeps webhooks to admins in the browser and refuses private addresses", async () => {
    await expect(as("u_ines").webhooks.list()).rejects.toThrow(/admins/);
    await expect(client({ authorization: "Bearer oct_mara" }).webhooks.list()).rejects.toThrow();
    await expect(as("u_mara").webhooks.create({ url: "http://127.0.0.1:8080/hook" })).rejects.toThrow();
    expect(await as("u_mara").webhooks.list()).toEqual([]);
  });

  it("gives credentials only what their scopes allow", async () => {
    const mara = as("u_mara");
    await mara.workspace.update({ aiWriteEnabled: true, aiWriteReview: true });
    const notes = client({ authorization: "Bearer oct_notes" });
    const writeOnly = client({ authorization: "Bearer oct_writeonly" });
    const wiki = client({ authorization: "Bearer oct_mara" });

    // A notes-only key sees no shared space, member list or proposal.
    await expect(notes.space.get({ idOrSlug: "handbook" })).rejects.toThrow(/not found/i);
    await expect(notes.space.members({ id: "s_wiki" })).rejects.toThrow(/not found/i);
    await expect(notes.proposals.list()).rejects.toThrow(/shared wiki/);
    expect(await notes.proposals.count()).toEqual({ pending: 0 });

    // Writing needs reading: a write-only key cannot probe titles through a proposal preview.
    const secret = await mara.page.create({ spaceId: "s_board", title: "Board secret", markdown: "x" });
    await expect(
      writeOnly.proposals.create({
        kind: "page.create",
        spaceId: "s_board",
        parentId: secret.id,
        title: "Probe",
        markdown: "x",
      }),
    ).rejects.toThrow();

    // The preview is built with the key's rights, not the person's full session.
    await handle.db.insert(space).values({
      id: "s_mara_notes",
      organizationId: ORG,
      name: "Mara",
      slug: "mara-notes",
      kind: "personal",
      ownerId: "u_mara",
    });
    const note = await mara.page.create({ spaceId: "s_mara_notes", title: "Salary talk", markdown: "x" });
    const holidays = await mara.page.create({ spaceId: "s_wiki", title: "Leave", markdown: "x" });
    const proposal = await wiki.proposals.create({
      kind: "page.edit",
      pageId: holidays.id,
      edit: { mode: "append", markdown: "See [[Salary talk]]." },
    });
    const detail = await mara.proposals.get({ id: proposal.id });
    expect(JSON.stringify(detail.preview)).not.toContain(note.id);
  });
});
