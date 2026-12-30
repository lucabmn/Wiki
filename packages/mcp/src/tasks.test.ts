import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { createPage, getPage } from "@octavo/core/pages";
import { ALL_SCOPES, type Principal, type Scope } from "@octavo/core/principal";
import { decideProposal, getProposal } from "@octavo/core/proposals";
import { createSpace, ensurePersonalSpace } from "@octavo/core/spaces";
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { auditLog, member, organization, user, workspaceSettings } from "@octavo/db/schema";
import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { createOctavoMcpServer } from "./server.ts";

const ORG = "org_mcp_tasks";
let handle: DatabaseHandle;
let pageId = "";

const person = (userId: string, role: Principal["role"], extra: Partial<Principal> = {}): Principal => ({
  userId,
  organizationId: ORG,
  role,
  via: "session",
  scopes: ALL_SCOPES,
  actorLabel: userId,
  ...extra,
});
const mara = person("u_mara", "owner");
const ines = person("u_ines", "editor");
const claude = (scopes: Scope[] = [...ALL_SCOPES]) =>
  person("u_ines", "editor", { via: "oauth", client: "Claude", scopes });

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  const createdAt = new Date();
  await db.insert(organization).values({ id: ORG, name: "Fernhill", slug: "fernhill", createdAt });
  await db.insert(workspaceSettings).values({ organizationId: ORG });
  for (const [id, name, role] of [
    ["u_mara", "Mara Lindqvist", "owner"],
    ["u_ines", "Ines Ferreira", "editor"],
  ] as const) {
    await db.insert(user).values({ id, name, email: `${id}@example.test` });
    await db.insert(member).values({ id: `m_${id}`, organizationId: ORG, userId: id, role, createdAt });
  }
  const spaceId = (await createSpace(db, mara, { name: "Team" })).id;
  pageId = (
    await createPage(db, mara, {
      spaceId,
      title: "Move",
      markdown:
        "- [ ] Book the van [@Ines](/people/u_ines) [day](/date/2027-01-15)\n- [ ] Order desks [@Mara](/people/u_mara)",
    })
  ).id;
  await createPage(db, ines, {
    spaceId: (await ensurePersonalSpace(db, ines)).id,
    title: "Mine",
    markdown: "- [ ] Call the dentist [day](/date/2027-01-02)",
  });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

const review = (aiWriteReview: boolean) =>
  handle.db
    .update(workspaceSettings)
    .set({ aiWriteEnabled: true, aiWriteReview })
    .where(eq(workspaceSettings.organizationId, ORG));
beforeEach(() => review(false));

async function connect(principal: Principal) {
  const server = await createOctavoMcpServer({
    db: handle.db,
    principal,
    baseUrl: "https://wiki.example.test",
    meta: {},
    clientId: "client_test",
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "vitest", version: "1.0.0" });
  await client.connect(clientSide);
  await client.listTools();
  return async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as Called;
}
const texts = (result: Called) => result.structuredContent.tasks?.map((t) => t.text);
const lastAudit = async () =>
  (await handle.db.select().from(auditLog).orderBy(desc(auditLog.createdAt)).limit(1))[0];

/** What the two tools answer with, all parts together. */
type Called = CallToolResult & {
  structuredContent: {
    tasks?: { text: string }[];
    people?: { id: string; name: string }[];
    status?: string;
    done?: boolean;
    proposal?: { id: string } | null;
  };
};

describe("list_tasks", () => {
  it("lists the person's tasks, everyone's or one colleague's", async () => {
    const call = await connect(claude());
    expect(texts(await call("list_tasks"))).toEqual(["Call the dentist", "Book the van"]);
    const row = await lastAudit();
    expect(row).toMatchObject({ action: "ai.list_tasks", targetId: null });
    expect(row?.metadata).toMatchObject({ private: true, privateCount: 1, resultCount: 2 });
    expect(texts(await call("list_tasks", { who: "mara" }))).toEqual(["Order desks"]);
    expect(texts(await call("list_tasks", { who: "u_mara" }))).toEqual(["Order desks"]);
    expect(texts(await call("list_tasks", { who: "everyone" }))).toHaveLength(3);
    // Without the notes scope private tasks do not exist.
    const wiki = await connect(claude(["wiki:read"]));
    expect(texts(await wiki("list_tasks"))).toEqual(["Book the van"]);
  });

  it("company_context names people with their ids and nothing more", async () => {
    const call = await connect(claude());
    const all = await call("company_context");
    expect(all.structuredContent.people).toEqual([
      { id: "u_ines", name: "Ines Ferreira" },
      { id: "u_mara", name: "Mara Lindqvist" },
    ]);
    expect(JSON.stringify(all)).not.toContain("@example.test");
    const found = await call("company_context", { person: "lind" });
    expect(found.structuredContent.people).toEqual([{ id: "u_mara", name: "Mara Lindqvist" }]);
  });
});

describe("complete_task", () => {
  const van = () => ({ page: pageId, index: 0, text: "Book the van" });

  it("ticks directly when the workspace allows it", async () => {
    const call = await connect(claude());
    const done = await call("complete_task", van());
    expect(done.structuredContent).toMatchObject({ status: "done", done: true, proposal: null });
    expect(texts(await call("list_tasks", { done: true }))).toEqual(["Book the van"]);
    expect((await call("complete_task", { ...van(), done: false })).isError).toBeFalsy();
    const wrong = await call("complete_task", { ...van(), text: "Book a van" });
    expect(wrong.isError).toBe(true);
    const readOnly = await connect(claude(["wiki:read"]));
    expect((await readOnly("complete_task", van())).isError).toBe(true);
    expect(texts(await call("list_tasks", { who: "everyone", done: true }))).toEqual([]);
  });

  it("waits for approval when the workspace wants that, several on one page too", async () => {
    await review(true);
    const call = await connect(claude());
    const first = await call("complete_task", van());
    const second = await call("complete_task", { page: pageId, index: 1, text: "Order desks" });
    expect(first.structuredContent.status).toBe("awaiting_approval");
    expect((await call("complete_task", { ...van(), text: "gone" })).isError).toBe(true);
    const ids = [first, second].map((r) => r.structuredContent.proposal?.id as string);
    const proposal = await getProposal(handle.db, ines, ids[0] as string);
    expect(proposal.preview.after).toContain("- [x] Book the van");
    expect(proposal.preview.before).toContain("- [ ] Book the van");
    for (const id of ids) {
      expect((await getProposal(handle.db, ines, id)).outdated).toBe(false);
      expect(await decideProposal(handle.db, ines, id, { decision: "approve" })).toMatchObject({
        status: "applied",
      });
    }
    const { contentMarkdown } = await getPage(handle.db, ines, pageId);
    expect(contentMarkdown.match(/- \[x\]/g)?.length).toBe(2);
  });
});
