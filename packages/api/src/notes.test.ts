import type { Auth } from "@octavo/auth";
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { member, organization, space, user } from "@octavo/db/schema";
import { createRouterClient } from "@orpc/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { ApiContext } from "./context.ts";
import { router } from "./router.ts";

const ORG = "org_fern";
let handle: DatabaseHandle;

type Key = { referenceId: string; name: string; metadata: { organizationId: string; scopes: string[] } };
const KEYS: Record<string, Key> = {
  oct_notes: {
    referenceId: "u_ines",
    name: "Langdock",
    metadata: { organizationId: ORG, scopes: ["wiki:read", "notes"] },
  },
  oct_wiki: {
    referenceId: "u_ines",
    name: "Old key",
    metadata: { organizationId: ORG, scopes: ["wiki:read", "wiki:write"] },
  },
};

/** Sessions by header, API keys by bearer token: just enough of Better Auth for the procedures. */
const auth = {
  api: {
    getSession: async ({ headers }: { headers: Headers }) => {
      const userId = headers.get("x-test-user");
      return userId ? { session: { userId, activeOrganizationId: ORG } } : null;
    },
    verifyApiKey: async ({ body }: { body: { key: string } }) => {
      const key = KEYS[body.key];
      return key ? { valid: true, key } : { valid: false, key: null };
    },
  },
} as unknown as Auth;

function client(headers: Record<string, string>) {
  return createRouterClient(router, {
    context: (): ApiContext => ({ db: handle.db, auth, headers: new Headers(headers), meta: {} }),
  });
}
const as = (userId: string) => client({ "x-test-user": userId });
const withKey = (key: string) => client({ authorization: `Bearer ${key}` });

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  const now = new Date();
  for (const [id, name] of [
    ["u_mara", "Mara"],
    ["u_jonas", "Jonas"],
    ["u_ines", "Ines"],
  ] as const) {
    await db.insert(user).values({ id, name, email: `${id}@example.test` });
  }
  await db.insert(organization).values({ id: ORG, name: "Fernhill", slug: "fernhill", createdAt: now });
  await db.insert(member).values([
    { id: "m1", organizationId: ORG, userId: "u_mara", role: "owner", createdAt: now },
    { id: "m2", organizationId: ORG, userId: "u_jonas", role: "admin", createdAt: now },
    { id: "m3", organizationId: ORG, userId: "u_ines", role: "editor", createdAt: now },
  ]);
  await db.insert(space).values({ id: "s_wiki", organizationId: ORG, name: "Handbook", slug: "handbook" });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("private notes API", () => {
  let noteId = "";
  let wikiPageId = "";

  it("creates the private space on first use and keeps it to its owner", async () => {
    const ines = as("u_ines");
    const personal = await ines.notes.space();
    expect(personal).toMatchObject({ kind: "personal", visibility: "private" });
    const wikiPage = await ines.page.create({
      spaceId: "s_wiki",
      title: "Expense policy",
      markdown: "Receipts.",
    });
    wikiPageId = wikiPage.id;
    const note = await ines.notes.create({ title: "Raise prep", markdown: "See [[Expense policy]]." });
    noteId = note.id;
    expect(note.wikiLinks).toEqual([{ title: "Expense policy", pageId: wikiPageId }]);
    expect((await ines.notes.tree()).map((p) => p.id)).toEqual([noteId]);
    expect((await ines.page.links({ id: wikiPageId })).backlinks).toMatchObject([
      { id: noteId, isPrivate: true },
    ]);
    const got = await ines.page.get({ id: noteId });
    expect(got).toMatchObject({ isPrivate: true, space: { kind: "personal" } });

    for (const other of [as("u_mara"), as("u_jonas")]) {
      await expect(other.page.get({ id: noteId })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(other.page.tree({ spaceId: personal.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(other.page.links({ id: noteId })).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect((await other.page.links({ id: wikiPageId })).backlinks).toEqual([]);
      expect((await other.space.list()).map((s) => s.id)).not.toContain(personal.id);
      expect(JSON.stringify(await other.page.changes({ since: new Date(0) }))).not.toContain(noteId);
      expect(JSON.stringify(await other.me.activity({}))).not.toContain("Raise");
      // Their own private space is a different one.
      expect((await other.notes.space()).id).not.toBe(personal.id);
    }
    const audit = await as("u_mara").audit.list({ limit: 200 });
    expect(JSON.stringify(audit)).not.toMatch(/Raise prep|Expense policy\]\]/);
    expect(JSON.stringify(audit)).not.toContain(noteId);
  });

  it("edits a section and shows which client wrote what", async () => {
    const key = withKey("oct_notes");
    const note = await key.notes.create({ title: "Plan", markdown: "## Goals\n\nOne.\n\n## Risks\n\nNone." });
    expect(note).toMatchObject({ createdVia: "Langdock" });
    const edited = await key.page.edit({
      id: note.id,
      mode: "replace_section",
      section: "Goals",
      markdown: "Two.",
    });
    expect(edited.contentMarkdown).toMatch(/## Goals\s+Two\.\s+## Risks\s+None\./);
    expect(edited.updatedVia).toBe("Langdock");
  });

  it("gives credentials without the notes scope no private space at all", async () => {
    const old = withKey("oct_wiki");
    await expect(old.notes.space()).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(old.notes.memories()).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(old.page.get({ id: noteId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    // A notes-only key can write notes but not the shared wiki.
    await expect(
      withKey("oct_notes").page.create({ spaceId: "s_wiki", title: "x", markdown: "x" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("lists, updates and forgets memories; personal switch only from a session", async () => {
    const key = withKey("oct_notes");
    const saved = await key.notes.remember({ title: "Style", markdown: "Short answers." });
    expect(saved.outcome).toBe("created");
    const list = await as("u_ines").notes.memories({ q: "short", via: "Langdock" });
    expect(list).toMatchObject({ total: 1, items: [{ id: saved.page.id, firstLine: "Short answers." }] });
    expect((await as("u_ines").notes.tree({ memories: false })).map((p) => p.id)).not.toContain(
      saved.page.id,
    );
    expect(await as("u_mara").notes.memories()).toMatchObject({ total: 0 });

    await expect(key.notes.updateSettings({ aiMemoryEnabled: false })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await as("u_ines").notes.updateSettings({ aiMemoryEnabled: false });
    expect(await key.notes.settings()).toEqual({ aiMemoryEnabled: false, workspaceAiMemoryEnabled: true });
    await expect(key.notes.remember({ title: "x", markdown: "x" })).rejects.toMatchObject({
      code: "FORBIDDEN",
      data: { reason: "memoryOffPerson" },
    });
    await as("u_ines").notes.updateSettings({ aiMemoryEnabled: true });

    await as("u_mara").workspace.update({ aiMemoryEnabled: false });
    await expect(withKey("oct_notes").notes.remember({ title: "x", markdown: "x" })).rejects.toMatchObject({
      data: { reason: "memoryOffWorkspace" },
    });
    expect((await as("u_mara").workspace.get()).aiMemoryEnabled).toBe(false);
    await as("u_mara").workspace.update({ aiMemoryEnabled: true });

    await expect(as("u_mara").notes.forget({ id: saved.page.id })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(await withKey("oct_notes").notes.forget({ id: saved.page.id })).toEqual({ ok: true });
  });

  it("publishes a note into a shared space, never the other way round", async () => {
    const ines = as("u_ines");
    const personal = await ines.notes.space();
    await expect(ines.notes.publish({ id: noteId, spaceId: personal.id })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(
      ines.page.move({ id: wikiPageId, spaceId: personal.id, parentId: null }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await ines.notes.publish({ id: noteId, spaceId: "s_wiki" });
    expect(await as("u_mara").page.get({ id: noteId })).toMatchObject({
      isPrivate: false,
      space: { id: "s_wiki" },
    });
  });
});
