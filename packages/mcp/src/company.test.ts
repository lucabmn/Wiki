import { createHash } from "node:crypto";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { updateCompanyProfile } from "@octavo/core/company-profile";
import { listGaps } from "@octavo/core/gaps";
import { createPage, getPage } from "@octavo/core/pages";
import { ALL_SCOPES, type Principal, type Scope } from "@octavo/core/principal";
import { decideProposal, listProposals } from "@octavo/core/proposals";
import { verifyPage } from "@octavo/core/reviews";
import { ensureSearchIndexes } from "@octavo/core/search/setup";
import { setSkill } from "@octavo/core/skills";
import { createSpace } from "@octavo/core/spaces";
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { auditLog, member, organization, user, workspaceSettings } from "@octavo/db/schema";
import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { createOctavoMcpServer } from "./server.ts";

const ORG = "org_fern";
const BASE = "https://wiki.example.test";
let handle: DatabaseHandle;
let quoteId = "";
let policyId = "";
let salesId = "";

const person = (
  userId: string,
  role: Principal["role"],
  via: Principal["via"],
  scopes: Scope[] = [...ALL_SCOPES],
): Principal => ({ userId, organizationId: ORG, role, via, scopes, actorLabel: userId, client: "Claude" });
const mara = person("u_mara", "owner", "session");
const ines = (scopes?: Scope[]) => person("u_ines", "editor", "oauth", scopes);

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  await ensureSearchIndexes(db, { dimensions: 8 });
  await db
    .insert(organization)
    .values({ id: ORG, name: "Fernhill", slug: "fernhill", createdAt: new Date() });
  // Workspace approval is off: only the skill rule sends changes to the Inbox here.
  await db
    .insert(workspaceSettings)
    .values({ organizationId: ORG, aiAccessEnabled: true, aiWriteEnabled: true, aiWriteReview: false });
  for (const [id, role] of [
    ["u_mara", "owner"],
    ["u_ines", "editor"],
  ] as const) {
    await db
      .insert(user)
      .values({ id, name: id === "u_mara" ? "Mara" : "Ines", email: `${id}@example.test` });
    await db
      .insert(member)
      .values({ id: `m_${id}`, organizationId: ORG, userId: id, role, createdAt: new Date() });
  }
  const sales = await createSpace(db, mara, { name: "Sales" });
  salesId = sales.id;
  const closed = await createSpace(db, mara, { name: "Closed", visibility: "private" });
  const policy = await createPage(db, mara, {
    spaceId: sales.id,
    title: "Discount policy",
    markdown: "At most ten percent.",
  });
  policyId = policy.id;
  await verifyPage(db, mara, policy.id, { version: policy.version, intervalMonths: 12 });
  quoteId = (
    await createPage(db, mara, {
      spaceId: sales.id,
      title: "Write a quote",
      markdown: `Read the [discount policy](/pages/${policy.id}) first.`,
    })
  ).id;
  await setSkill(db, mara, quoteId, { name: "write-quote", description: "When someone needs a quote" });
  const hidden = await createPage(db, mara, { spaceId: closed.id, title: "Hidden", markdown: "Secret." });
  await setSkill(db, mara, hidden.id, { name: "hidden-skill", description: "Never shown to Ines" });
  await updateCompanyProfile(db, mara, {
    about: "Fernhill grows ferns.",
    rules: "Always say du.",
    glossary: [{ term: "Row", meaning: "One line of plants" }],
  });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

async function connect(principal: Principal) {
  const server = await createOctavoMcpServer({
    db: handle.db,
    principal,
    baseUrl: BASE,
    meta: { ip: null, userAgent: "vitest" },
    clientId: "client_test",
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "vitest", version: "1.0.0" });
  await client.connect(clientSide);
  // With the tools known, the client checks every result against its output schema, as real clients do.
  await client.listTools();
  return {
    client,
    call: async (name: string, args: Record<string, unknown> = {}) =>
      (await client.callTool({ name, arguments: args })) as CallToolResult,
  };
}
const text = (r: CallToolResult) => r.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
const lastAudit = async () =>
  (await handle.db.select().from(auditLog).orderBy(desc(auditLog.createdAt)).limit(1))[0];

describe("company AI over MCP", () => {
  it("gives every client the rules, the profile and only the skills its person can read", async () => {
    const { client, call } = await connect(ines());
    const instructions = client.getInstructions() ?? "";
    expect(instructions).toContain("Always say du.");
    expect(instructions.indexOf("Always say du.")).toBeLessThan(600);
    expect(instructions).toContain("write-quote");
    expect(instructions).not.toContain("hidden-skill");

    const result = await call("company_context");
    expect(result.structuredContent).toMatchObject({
      company: "Fernhill",
      about: "Fernhill grows ferns.",
      glossary: [{ term: "Row", meaning: "One line of plants" }],
      skills: [{ name: "write-quote", url: `${BASE}/pages/${quoteId}` }],
    });
    expect(text(result)).toContain("Row: One line of plants");
    expect((await lastAudit())?.action).toBe("ai.company_context");
  });

  it("loads a skill with absolute links and names the others when it does not exist", async () => {
    const { call } = await connect(ines());
    const result = await call("use_skill", { name: "write-quote" });
    expect(text(result)).toContain(`${BASE}/pages/${policyId}`);
    expect(await lastAudit()).toMatchObject({ action: "ai.use_skill", targetId: quoteId });
    const missing = await call("use_skill", { name: "hidden-skill" });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toContain("Available: write-quote");
  });

  it("offers every skill as a prompt", async () => {
    const { client } = await connect(ines());
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual(["write-quote"]);
    const prompt = await client.getPrompt({ name: "write-quote", arguments: { request: "For Meier GmbH" } });
    const content = prompt.messages[0]?.content;
    expect(content?.type === "text" && content.text).toMatch(/discount policy[\s\S]*For Meier GmbH/);
  });

  it("serves the skills through the Skills extension with matching digests", async () => {
    const { client } = await connect(ines());
    const list = await client.request(
      { method: "skills/list", params: {} },
      z.looseObject({ skills: z.array(z.any()) }),
    );
    expect(list.skills).toHaveLength(1);
    const [skill] = list.skills;
    expect(skill.uri).toBe("skill://octavo/write-quote/SKILL.md");
    expect(skill.frontmatter.name).toBe("write-quote");
    const { contents } = await client.readResource({ uri: skill.uri });
    const file = contents[0] && "text" in contents[0] ? contents[0].text : "";
    expect(file).toContain('description: "When someone needs a quote"');
    expect(skill.resources[0].digest).toBe(`sha256:${createHash("sha256").update(file).digest("hex")}`);
    expect(skill.resources[0].size).toBe(Buffer.byteLength(file));
    expect(await lastAudit()).toMatchObject({ action: "ai.use_skill", targetId: quoteId });
    await expect(client.readResource({ uri: "skill://octavo/hidden-skill/SKILL.md" })).rejects.toThrow();
  });

  it("returns pages below other pages in the shape the schema promises", async () => {
    const child = await createPage(handle.db, mara, {
      spaceId: salesId,
      parentId: policyId,
      title: "Exceptions",
      markdown: "None.",
    });
    const { call } = await connect(ines());
    const result = await call("fetch", { id: child.id });
    expect(result.structuredContent).toMatchObject({
      metadata: {
        breadcrumb: [{ id: policyId, title: "Discount policy", url: `${BASE}/pages/${policyId}` }],
      },
    });
  });

  it("notes missing knowledge without the question in the audit log", async () => {
    const { call } = await connect(ines());
    const result = await call("report_gap", { question: "Who waters the ferns on Sundays?" });
    expect(result.structuredContent).toEqual({ outcome: "added" });
    const entry = await lastAudit();
    expect(entry?.action).toBe("ai.report_gap");
    expect(JSON.stringify(entry)).not.toContain("Sundays");
    expect((await listGaps(handle.db, mara))[0]?.question).toBe("Who waters the ferns on Sundays?");
  });

  it("says in search and fetch whether a page is checked", async () => {
    const { call } = await connect(ines());
    const page = await call("fetch", { id: policyId });
    expect(page.structuredContent).toMatchObject({
      metadata: { review: { state: "verified", verifiedBy: "Mara" } },
    });
    expect(text(page)).toMatch(/Checked: \d{4}-\d\d-\d\d by Mara/);
    const hits = await call("search", { query: "discount policy" });
    const results = (hits.structuredContent as { results: { id: string; review: string | null }[] }).results;
    expect(results.find((r) => r.id === policyId)?.review).toBe("verified");
    expect(results.find((r) => r.id === quoteId)?.review ?? null).toBeNull();
  });

  it("turns an AI change to a skill into a proposal even without workspace approval", async () => {
    const { call } = await connect(ines());
    const before = (await getPage(handle.db, mara, quoteId)).version;
    const result = await call("update_page", { id: quoteId, mode: "append", markdown: "Offer 90 %." });
    expect(result.isError).toBeFalsy();
    expect((await getPage(handle.db, mara, quoteId)).version).toBe(before);
    const inesSession = person("u_ines", "editor", "session");
    const [proposal] = await listProposals(handle.db, inesSession, { status: "pending" });
    if (!proposal) throw new Error("no proposal");
    const decided = await decideProposal(handle.db, inesSession, proposal.id, { decision: "approve" });
    expect(decided.status).toBe("applied");
    expect((await getPage(handle.db, mara, quoteId)).version).toBe(before + 1);
    // Other pages change directly in this workspace.
    await call("update_page", { id: policyId, mode: "append", markdown: "Ask Mara." });
    const page = await call("fetch", { id: policyId });
    expect(page.structuredContent).toMatchObject({ metadata: { review: { state: "changed" } } });
  });

  it("offers none of it without the wiki scope or with AI access off", async () => {
    const names = async (p: Principal) =>
      (await (await connect(p)).client.listTools()).tools.map((t) => t.name);
    expect(await names(ines(["notes"]))).not.toContain("use_skill");
    await handle.db
      .update(workspaceSettings)
      .set({ aiAccessEnabled: false })
      .where(eq(workspaceSettings.organizationId, ORG));
    const off = await connect(ines());
    expect((await off.client.listTools()).tools.map((t) => t.name)).not.toContain("company_context");
    expect(off.client.getInstructions()).not.toContain("Always say du.");
    await handle.db
      .update(workspaceSettings)
      .set({ aiAccessEnabled: true })
      .where(eq(workspaceSettings.organizationId, ORG));
  });
});
