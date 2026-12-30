import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { updateMemory } from "@octavo/core/memory";
import { createPage, editPage } from "@octavo/core/pages";
import { ALL_SCOPES, type Principal, type Scope } from "@octavo/core/principal";
import { configureEmbeddings } from "@octavo/core/search/embeddings";
import { processSearchJobs } from "@octavo/core/search/indexer";
import { ensureSearchIndexes } from "@octavo/core/search/setup";
import { setPageRestrictions } from "@octavo/core/restrictions";
import { createSpace } from "@octavo/core/spaces";
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import {
  aiProposal,
  auditLog,
  member,
  memberSettings,
  organization,
  page,
  pageVersion,
  user,
  workspaceSettings,
} from "@octavo/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { createOctavoMcpServer } from "./server.ts";

const ORG = "org_fern";
const BASE = "https://wiki.example.test";
const DIMS = 8;
let handle: DatabaseHandle;
let privateSpaceId = "";
let secretPageId = "";
let handbookPageId = "";

const person = (
  userId: string,
  role: Principal["role"],
  via: Principal["via"],
  scopes: Scope[],
  client?: string,
) =>
  ({
    userId,
    organizationId: ORG,
    role,
    via,
    scopes,
    actorLabel: `${userId} (${via})`,
    ...(client ? { client } : {}),
  }) satisfies Principal;

const owner = person("u_mara", "owner", "session", [...ALL_SCOPES]);
const WIKI_ONLY: Scope[] = ["wiki:read", "wiki:write"];

/** Same words always give the same vector, so search is deterministic without a model. */
function fakeEmbedder() {
  const vectorOf = (text: string) => {
    const v = Array<number>(DIMS).fill(0);
    for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
      let h = 0;
      for (const ch of word) h = (h * 31 + (ch.codePointAt(0) ?? 0)) % 9973;
      v[h % DIMS] = (v[h % DIMS] ?? 0) + 1;
    }
    const norm = Math.hypot(...v) || 1;
    return v.map((x) => x / norm);
  };
  return {
    name: "fake",
    model: "fake-model",
    dimensions: DIMS,
    embed: async (texts: string[]) => texts.map(vectorOf),
  };
}

const indexEverything = async () => {
  while ((await processSearchJobs(handle.db, 50)) > 0);
};

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  await ensureSearchIndexes(db, { dimensions: DIMS });
  configureEmbeddings({ name: "fake", model: "fake-model", dimensions: DIMS }, fakeEmbedder);
  await db.insert(user).values([
    { id: "u_mara", name: "Mara", email: "mara@example.test" },
    { id: "u_jonas", name: "Jonas", email: "jonas@example.test" },
    { id: "u_ines", name: "Ines", email: "ines@example.test" },
    { id: "u_theo", name: "Theo", email: "theo@example.test" },
  ]);
  await db
    .insert(organization)
    .values({ id: ORG, name: "Fernhill", slug: "fernhill", createdAt: new Date() });
  await db.insert(workspaceSettings).values({ organizationId: ORG });
  // AI memory is opt-in; Ines turned it on.
  await db.insert(memberSettings).values({ organizationId: ORG, userId: "u_ines", aiMemoryEnabled: true });
  await db.insert(member).values([
    { id: "m1", organizationId: ORG, userId: "u_mara", role: "owner", createdAt: new Date() },
    { id: "m2", organizationId: ORG, userId: "u_ines", role: "editor", createdAt: new Date() },
    { id: "m3", organizationId: ORG, userId: "u_theo", role: "viewer", createdAt: new Date() },
    { id: "m4", organizationId: ORG, userId: "u_jonas", role: "admin", createdAt: new Date() },
  ]);
  const people = await createSpace(db, owner, { name: "People", color: "rose" });
  const it = await createSpace(db, owner, { name: "IT & Security", visibility: "private", color: "iris" });
  privateSpaceId = it.id;
  handbookPageId = (
    await createPage(db, owner, {
      spaceId: people.id,
      title: "Handbook",
      markdown: "## Time off\n\n25 days.",
    })
  ).id;
  secretPageId = (
    await createPage(db, owner, { spaceId: it.id, title: "Break-glass accounts", markdown: "Vault path." })
  ).id;
  await indexEverything();
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

async function connect(principal: Principal) {
  const server = await createOctavoMcpServer({
    db: handle.db,
    principal,
    baseUrl: BASE,
    meta: { ip: "203.0.113.9", userAgent: "vitest" },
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

const text = (result: CallToolResult) =>
  result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");

const setAi = (values: {
  aiAccessEnabled?: boolean;
  aiWriteEnabled?: boolean;
  aiWriteReview?: boolean;
  aiMemoryEnabled?: boolean;
}) => handle.db.update(workspaceSettings).set(values).where(eq(workspaceSettings.organizationId, ORG));

const setPersonalMemory = (userId: string, aiMemoryEnabled: boolean) =>
  handle.db
    .insert(memberSettings)
    .values({ organizationId: ORG, userId, aiMemoryEnabled })
    .onConflictDoUpdate({
      target: [memberSettings.organizationId, memberSettings.userId],
      set: { aiMemoryEnabled },
    });

const lastAudit = async () =>
  (await handle.db.select().from(auditLog).orderBy(desc(auditLog.createdAt)).limit(1))[0];

/** A well-formed id of no page: the last character changed (ids are random and may end in any). */
const otherId = (id: string) => id.replace(/.$/, (last) => (last === "x" ? "y" : "x"));

const ines = (scopes: Scope[] = [...ALL_SCOPES]) => person("u_ines", "editor", "oauth", scopes, "Claude");

describe("octavo MCP server", () => {
  it("lists the tools with annotations and instructions; memory tools only with the notes scope", async () => {
    const { client } = await connect(ines());
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "company_context",
        "complete_task",
        "create_page",
        "fetch",
        "forget",
        "list_pages",
        "list_spaces",
        "list_tasks",
        "recall",
        "recent_changes",
        "remember",
        "report_gap",
        "search",
        "update_page",
        "use_skill",
      ].sort(),
    );
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.fetch?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    expect(byName.update_page?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(byName.create_page?.annotations).toMatchObject({ destructiveHint: false });
    expect(byName.forget?.annotations).toMatchObject({ destructiveHint: true });
    expect(byName.recall?.annotations).toMatchObject({ readOnlyHint: true });
    expect(Object.keys((byName.search?.inputSchema.properties as object) ?? {})).toContain("scope");
    expect(Object.keys((byName.search?.inputSchema.properties as object) ?? {})).toContain("alternatives");
    expect(Object.keys((byName.recall?.inputSchema.properties as object) ?? {})).toContain("alternatives");
    expect(tools.every((t) => t.annotations?.title && t.description && t.outputSchema)).toBe(true);
    const instructions = client.getInstructions() ?? "";
    expect(instructions).toContain("Fernhill");
    expect(instructions).toContain("Ines");
    expect(instructions).toMatch(/call recall without a query/);
    expect(instructions).toContain("via Claude");
    // The test pages are too short to tell their language.
    expect(instructions).toMatch(/pass alternatives with search: the same question in the language the wiki/);

    const wikiOnly = await connect(ines(WIKI_ONLY));
    const names = (await wikiOnly.client.listTools()).tools.map((t) => t.name);
    expect(names).not.toContain("recall");
    expect(names).not.toContain("remember");
    expect(names).not.toContain("forget");
    const search = (await wikiOnly.client.listTools()).tools.find((t) => t.name === "search");
    expect(Object.keys((search?.inputSchema.properties as object) ?? {})).not.toContain("scope");
    expect(wikiOnly.client.getInstructions()).not.toMatch(/recall|private space/);
  });

  it("hides a private space and its pages from a non-member", async () => {
    const { call } = await connect(person("u_theo", "viewer", "api_key", ["wiki:read"]));
    const spaces = await call("list_spaces");
    const names = (spaces.structuredContent as { spaces: { name: string }[] }).spaces.map((s) => s.name);
    expect(names).toEqual(["People"]);

    const byId = await call("list_pages", { space: privateSpaceId });
    const byName = await call("list_pages", { space: "IT & Security" });
    const missing = await call("list_pages", { space: "does-not-exist" });
    expect(byId.isError).toBe(true);
    // Invisible and non-existent spaces produce the same answer, apart from the echoed reference.
    expect(text(byName).replace("IT & Security", "X")).toBe(text(missing).replace("does-not-exist", "X"));

    const secret = await call("fetch", { id: secretPageId });
    const nothing = await call("fetch", { id: "nope123" });
    expect(secret.isError).toBe(true);
    expect(text(secret).replace(secretPageId, "X")).toBe(text(nothing).replace("nope123", "X"));
    expect((await lastAudit())?.action).toBe("ai.fetch");
  });

  it("fetches a visible page by id or URL with an absolute link", async () => {
    const { call } = await connect(person("u_theo", "viewer", "oauth", ["wiki:read"]));
    const result = await call("fetch", { id: `${BASE}/pages/${handbookPageId}` });
    expect(result.isError).toBeFalsy();
    expect(text(result)).toContain("# Handbook");
    expect(text(result)).toContain("25 days.");
    expect(result.structuredContent).toMatchObject({
      id: handbookPageId,
      url: `${BASE}/pages/${handbookPageId}`,
    });
    const row = await lastAudit();
    expect(row).toMatchObject({ action: "ai.fetch", actorType: "oauth_client", targetId: handbookPageId });
    expect(row?.metadata).toMatchObject({ clientId: "client_test", outcome: "ok" });
  });

  it("refuses writes without the write scope, and with AI writes off", async () => {
    await setAi({ aiWriteEnabled: true });
    const readOnly = await connect(person("u_ines", "editor", "api_key", ["wiki:read"]));
    const denied = await readOnly.call("create_page", { space: "people", title: "X", markdown: "x" });
    expect(denied.isError).toBe(true);
    expect(text(denied)).toMatch(/may not write to the shared wiki/);
    expect((await lastAudit())?.metadata).toMatchObject({ outcome: "read_only_credential" });

    await setAi({ aiWriteEnabled: false });
    const writer = await connect(person("u_ines", "editor", "api_key", [...ALL_SCOPES]));
    const off = await writer.call("create_page", { space: "people", title: "X", markdown: "x" });
    expect(text(off)).toMatch(/Allow AI to write/);
    expect((await lastAudit())?.metadata).toMatchObject({ outcome: "ai_write_off" });
    expect(writer.client.getInstructions()).toMatch(/cannot change the shared wiki/);
  });

  it("turns shared-wiki writes into proposals when the workspace wants approval", async () => {
    await setAi({ aiWriteEnabled: true, aiWriteReview: true });
    const { call, client } = await connect(ines());
    expect(client.getInstructions()).toMatch(/approved first/);
    const pagesBefore = (await handle.db.select({ id: page.id }).from(page)).length;

    const proposed = await call("create_page", {
      space: "People",
      title: "Travel policy",
      markdown: "Book early.",
    });
    expect(proposed.isError).toBeFalsy();
    expect(text(proposed)).toMatch(/nothing changed yet/);
    const structured = proposed.structuredContent as {
      status: string;
      id: null;
      proposal: { id: string; url: string };
    };
    expect(structured).toMatchObject({ status: "awaiting_approval", id: null });
    expect(structured.proposal.url).toBe(`${BASE}/inbox?id=${structured.proposal.id}`);

    const edit = await call("update_page", {
      id: handbookPageId,
      mode: "append",
      markdown: "One more line.",
    });
    expect(edit.structuredContent).toMatchObject({ status: "awaiting_approval", id: handbookPageId });
    expect((await handle.db.select({ id: page.id }).from(page)).length).toBe(pagesBefore);

    const rows = await handle.db.select().from(aiProposal).where(eq(aiProposal.assigneeId, "u_ines"));
    expect(rows.map((r) => [r.kind, r.status, r.sourceType, r.sourceLabel])).toEqual([
      ["page.create", "pending", "oauth", "Claude"],
      ["page.edit", "pending", "oauth", "Claude"],
    ]);
    const [toolRow] = await handle.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "ai.page_update"))
      .orderBy(desc(auditLog.createdAt))
      .limit(1);
    expect(toolRow).toMatchObject({ targetType: "proposal" });
    expect(toolRow?.metadata).toMatchObject({ proposal: true, outcome: "ok" });

    // Private notes are the person's own: no approval needed.
    const note = await call("create_page", { space: "private", title: "Ideas", markdown: "x" });
    expect(note.structuredContent).toMatchObject({ status: "done", private: true });
    // Keep the memory tests below starting from an empty private space.
    await handle.db.delete(page).where(eq(page.id, (note.structuredContent as { id: string }).id));
    await setAi({ aiWriteReview: false });
  });

  it("creates pages, edits sections and resolves [[links]], as the person via the client", async () => {
    await setAi({ aiWriteEnabled: true, aiWriteReview: false });
    const { call } = await connect(ines());
    const created = await call("create_page", {
      space: "People",
      title: "Parental leave",
      markdown:
        "Intro.\n\n## Eligibility\n\nEveryone.\n\n## Process\n\nAsk HR. See [[handbook]] and [[No such page]].",
    });
    expect(created.isError).toBeFalsy();
    const { id, links } = created.structuredContent as { id: string; links: unknown };
    expect(links).toEqual([
      { title: "handbook", pageId: handbookPageId },
      { title: "No such page", pageId: null },
    ]);
    expect(text(created)).toMatch(/No page found for \[\[No such page\]\]/);
    expect(await lastAudit()).toMatchObject({ action: "ai.page_create", targetId: id });
    const [row] = await handle.db.select().from(page).where(eq(page.id, id));
    expect(row).toMatchObject({ createdVia: "Claude", updatedVia: "Claude" });

    const edited = await call("update_page", {
      id,
      mode: "replace_section",
      section: "eligibility",
      markdown: "After six months.",
    });
    expect(edited.isError).toBeFalsy();
    const prepended = await call("update_page", { id, mode: "prepend", markdown: "Updated in 2026." });
    expect(prepended.isError).toBeFalsy();
    const fetched = await call("fetch", { id });
    expect(text(fetched)).toMatch(
      /Updated in 2026\.[\s\S]*Intro\.[\s\S]*## Eligibility\s+After six months\.[\s\S]*## Process/,
    );
    expect(text(fetched)).not.toContain("Everyone.");
    expect(fetched.structuredContent).toMatchObject({
      links: { outgoing: [{ id: handbookPageId, title: "Handbook", private: false, memory: false }] },
    });
    const missingSection = await call("update_page", {
      id,
      mode: "append_to_section",
      section: "Nope",
      markdown: "x",
    });
    expect(missingSection.isError).toBe(true);
    expect(text(missingSection)).toMatch(/Eligibility/);

    const backlinks = await call("fetch", { id: handbookPageId });
    expect(backlinks.structuredContent).toMatchObject({
      links: { backlinks: [{ id, title: "Parental leave" }] },
    });

    const viewer = await connect(person("u_theo", "viewer", "oauth", [...ALL_SCOPES]));
    const forbidden = await viewer.call("update_page", { id, markdown: "Nope", mode: "replace" });
    expect(forbidden.isError).toBe(true);

    const hidden = await call("create_page", { space: privateSpaceId, title: "Sneaky", markdown: "x" });
    expect(text(hidden)).toMatch(/No space/);
  });

  it("labels how clearly each result matches and says when search runs on keywords only", async () => {
    const { call } = await connect(ines());
    const found = await call("search", { query: "time off", scope: "wiki" });
    expect(found.structuredContent).toMatchObject({
      mode: "hybrid",
      best: "strong",
      results: [{ id: handbookPageId, strength: "strong", status: "published" }],
    });
    expect(text(found)).toMatch(/^1 page in the shared wiki for "time off", best first\. Match: strong/);
    expect(text(found)).toContain("1. Handbook [strong] (space: People,");
    expect(text(found)).not.toMatch(/Keyword search only/);

    // Alternatives are searched with the query; in the shared wiki they are logged like the query, and not
    // at all when the search may reach private notes.
    const widened = await call("search", {
      query: "Urlaubsregeln",
      alternatives: ["time off"],
      scope: "wiki",
    });
    const widenedIds = (widened.structuredContent as { results: { id: string }[] }).results.map((r) => r.id);
    expect(widenedIds).toContain(handbookPageId);
    expect((await lastAudit())?.metadata).toMatchObject({
      query: "Urlaubsregeln",
      alternatives: ["time off"],
      alternativeCount: 1,
    });
    await call("search", { query: "Urlaubsregeln", alternatives: ["time off"] });
    const privateAudit = await lastAudit();
    expect(privateAudit?.metadata).toMatchObject({ alternativeCount: 1 });
    expect(JSON.stringify(privateAudit)).not.toMatch(/Urlaub|time off/);
    const tooMany = await call("search", { query: "time off", alternatives: ["a b", "c d", "e f", "g h"] });
    expect(tooMany.isError).toBe(true);

    // No embedding model: search falls back to keywords and must not pretend to understand meaning.
    configureEmbeddings({ name: "none", model: null, dimensions: null }, () => null);
    try {
      const loose = await call("search", { query: "time off zebra giraffe unicorn", scope: "wiki" });
      expect(loose.structuredContent).toMatchObject({
        mode: "keyword",
        best: "weak",
        results: [{ id: handbookPageId, strength: "weak" }],
      });
      expect(text(loose)).toMatch(/^Keyword search only: meaning-based search is unavailable/);
      expect(text(loose)).toContain(
        'Nothing in the shared wiki clearly matches "time off zebra giraffe unicorn". The 1 page below is only',
      );
      expect(text(loose)).toContain("try other words before concluding it is not covered");

      const none = await call("search", { query: "zebra giraffe", scope: "wiki" });
      expect(none.structuredContent).toMatchObject({ mode: "keyword", best: "none", results: [] });
      expect(text(none)).toMatch(
        /^Keyword search only: .*\nNothing in the shared wiki matches "zebra giraffe"/s,
      );
    } finally {
      configureEmbeddings({ name: "fake", model: "fake-model", dimensions: DIMS }, fakeEmbedder);
    }
  });

  it("refuses everything when AI access is off", async () => {
    await setAi({ aiAccessEnabled: false });
    const { call, client } = await connect(owner);
    for (const [name, args] of [
      ["list_spaces", {}],
      ["fetch", { id: handbookPageId }],
      ["search", { query: "time off", scope: "wiki" }],
      ["recall", {}],
    ] as const) {
      const result = await call(name, args);
      expect(result.isError).toBe(true);
      expect(text(result)).toMatch(/AI access is turned off/);
    }
    expect(client.getInstructions()).toMatch(/AI access is turned off/);
    await setAi({ aiAccessEnabled: true });
  });
});

describe("memory over MCP", () => {
  let memoryId = "";

  it("remembers, recalls and merges, recording the client and no titles in the audit log", async () => {
    const { call } = await connect(ines());
    const empty = await call("recall");
    expect(empty.isError).toBeFalsy();
    expect(text(empty)).toMatch(/memory is empty/);

    const saved = await call("remember", {
      title: "Report format preferences",
      content: "Ines wants weekly reports as three bullet points, in German. See [[Handbook]].",
    });
    expect(saved.isError).toBeFalsy();
    expect(saved.structuredContent).toMatchObject({
      outcome: "created",
      links: [{ pageId: handbookPageId }],
    });
    memoryId = (saved.structuredContent as { id: string }).id;
    const audit = await lastAudit();
    expect(audit).toMatchObject({ action: "ai.remember", targetId: null, targetLabel: null });
    expect(audit?.metadata).toMatchObject({ private: true, outcome: "ok" });
    expect(JSON.stringify(audit)).not.toMatch(/Report format|bullet/);

    const [row] = await handle.db.select().from(page).where(eq(page.id, memoryId));
    expect(row).toMatchObject({ isMemory: true, createdVia: "Claude" });

    const merged = await call("remember", {
      title: "report format PREFERENCES",
      content: "Also: no emojis.",
    });
    expect(merged.structuredContent).toMatchObject({ outcome: "merged", id: memoryId });

    const index = await call("recall");
    expect(index.structuredContent).toMatchObject({
      total: 1,
      memories: [{ id: memoryId, title: "Report format preferences", updatedVia: "Claude" }],
    });
    expect(text(index)).toContain("weekly reports as three bullet points");

    // No indexing step: a memory is found by recall right after remember (read your writes).
    const found = await call("recall", { query: "weekly reports bullet points" });
    expect(found.structuredContent).toMatchObject({
      mode: "hybrid",
      best: "strong",
      results: [{ id: memoryId, memory: true, strength: "strong" }],
    });
    expect(text(found)).toContain("Report format preferences [strong] (your memory,");
    const auditRecall = await lastAudit();
    expect(JSON.stringify(auditRecall)).not.toMatch(/weekly/);
    const translated = await call("recall", { query: "Berichtsformat", alternatives: ["weekly reports"] });
    expect(translated.structuredContent).toMatchObject({ results: [{ id: memoryId }] });
    const auditTranslated = await lastAudit();
    expect(auditTranslated?.metadata).toMatchObject({ alternativeCount: 1 });
    expect(JSON.stringify(auditTranslated)).not.toMatch(/Bericht|weekly/);

    const scoped = await call("search", { query: "weekly reports bullet points", scope: "memory" });
    expect(scoped.structuredContent).toMatchObject({
      results: [{ id: memoryId, private: true, memory: true }],
    });
    const wiki = await call("search", { query: "weekly reports bullet points", scope: "wiki" });
    const wikiIds = (wiki.structuredContent as { results: { id: string }[] }).results.map((r) => r.id);
    expect(wikiIds).not.toContain(memoryId);

    const updated = await call("remember", { id: memoryId, title: "Report format", content: "Two bullets." });
    expect(updated.structuredContent).toMatchObject({ outcome: "updated", title: "Report format" });
    const versions = await handle.db.select().from(pageVersion).where(eq(pageVersion.pageId, memoryId));
    expect(versions.every((v) => v.via === "Claude")).toBe(true);

    const spaces = await call("list_spaces");
    expect((spaces.structuredContent as { spaces: { private: boolean }[] }).spaces[0]).toMatchObject({
      private: true,
    });
  });

  it("keeps the memory invisible to everyone else, including admins and the workspace owner", async () => {
    for (const other of [
      person("u_mara", "owner", "oauth", [...ALL_SCOPES]),
      person("u_jonas", "admin", "api_key", [...ALL_SCOPES]),
      person("u_theo", "viewer", "oauth", [...ALL_SCOPES]),
    ]) {
      const { call } = await connect(other);
      const fetched = await call("fetch", { id: memoryId });
      const nothing = await call("fetch", { id: "nope123" });
      expect(text(fetched).replace(memoryId, "X")).toBe(text(nothing).replace("nope123", "X"));
      const search = await call("search", { query: "two bullets report format" });
      expect(JSON.stringify(search.structuredContent)).not.toContain(memoryId);
      const recall = await call("recall");
      expect(JSON.stringify(recall.structuredContent)).not.toContain(memoryId);
      const forget = await call("forget", { id: memoryId });
      expect(forget.isError).toBe(true);
      const edit = await call("update_page", { id: memoryId, mode: "append", markdown: "x" });
      expect(edit.isError).toBe(true);
      const backlinks = await call("fetch", { id: handbookPageId });
      expect(JSON.stringify(backlinks.structuredContent)).not.toContain(memoryId);
      const changes = await call("recent_changes", { days: 1 });
      expect(JSON.stringify(changes.structuredContent)).not.toContain(memoryId);
    }
    // The owner herself, through a connection without the notes scope, cannot see it either.
    const wikiOnly = await connect(ines(WIKI_ONLY));
    expect((await wikiOnly.call("fetch", { id: memoryId })).isError).toBe(true);
    const privateSpace = await wikiOnly.call("create_page", { space: "private", title: "x", markdown: "x" });
    expect(text(privateSpace)).toMatch(/not given access to the person's private notes/);
    expect((await lastAudit())?.metadata).toMatchObject({ outcome: "notes_not_granted" });
  });

  it("writes to the private space without wiki write access, and only while both memory switches are on", async () => {
    await setAi({ aiWriteEnabled: false });
    const notesOnly = await connect(ines(["wiki:read", "notes"]));
    const note = await notesOnly.call("create_page", {
      space: "private",
      title: "Draft idea",
      markdown: "Idea.",
    });
    expect(note.isError).toBeFalsy();
    expect(note.structuredContent).toMatchObject({ private: true });
    expect((await lastAudit())?.targetId).toBeNull();
    const wiki = await notesOnly.call("create_page", { space: "People", title: "x", markdown: "x" });
    expect(text(wiki)).toMatch(/may not write to the shared wiki/);

    await setAi({ aiWriteEnabled: true, aiMemoryEnabled: false });
    const off = await connect(ines());
    const denied = await off.call("remember", { title: "x", content: "x" });
    expect(denied.isError).toBe(true);
    expect(text(denied)).toMatch(/workspace owner or admin can turn on "AI memory"/);
    expect((await lastAudit())?.metadata).toMatchObject({ outcome: "memory_off_workspace" });
    const offRecall = await off.call("recall");
    expect(offRecall.isError).toBeFalsy();
    expect(offRecall.structuredContent).toMatchObject({ memoryEnabled: false, total: 0, memories: [] });
    expect(text(offRecall)).toMatch(/turned off for this workspace, so there are no memory entries/);
    expect(off.client.getInstructions()).toMatch(/Memory is off: recall shows no memory entries/);

    await setAi({ aiMemoryEnabled: true });
    await setPersonalMemory("u_ines", false);
    try {
      const personalOff = await connect(ines());
      // While memory is off the entries do not exist for AI clients: the same not found as a missing page.
      const edit = await personalOff.call("update_page", { id: memoryId, mode: "append", markdown: "x" });
      const missing = await personalOff.call("update_page", {
        id: "no_such_page",
        mode: "append",
        markdown: "x",
      });
      expect(text(edit).replace(memoryId, "<id>")).toBe(text(missing).replace("no_such_page", "<id>"));
      const note = await personalOff.call("create_page", { space: "private", title: "x", markdown: "x" });
      expect(text(note)).toMatch(/Settings > Profile > AI memory/);
      expect((await lastAudit())?.metadata).toMatchObject({ outcome: "memory_off_person" });
    } finally {
      await setPersonalMemory("u_ines", true);
    }
  });

  it("forgets only memory entries, into the trash", async () => {
    const { call } = await connect(ines());
    const handbook = await call("forget", { id: handbookPageId });
    expect(handbook.isError).toBe(true);
    const gone = await call("forget", { id: memoryId });
    expect(gone.isError).toBeFalsy();
    const [row] = await handle.db
      .select({ deletedAt: page.deletedAt })
      .from(page)
      .where(and(eq(page.id, memoryId)));
    expect(row?.deletedAt).toBeInstanceOf(Date);
    expect((await call("recall")).structuredContent).toMatchObject({ total: 0 });
  });
});

describe("memory kinds, timeline, batch fetch and usage over MCP", () => {
  const ids = { deploy: "", staging: "" };
  const token = `ghp_${"Zq9xW2".repeat(6)}`;
  type Recall = {
    around: string | null;
    total: number;
    memories: Array<{ id: string; title: string; kind: string | null; tokens: number; anchor: boolean }>;
  };

  it("offers the new parameters", async () => {
    const { client } = await connect(ines());
    const { tools } = await client.listTools();
    const props = (name: string) =>
      Object.keys((tools.find((t) => t.name === name)?.inputSchema.properties as object) ?? {});
    expect(props("recall")).toEqual(
      expect.arrayContaining(["kind", "since", "until", "around", "before", "after"]),
    );
    expect(props("remember")).toContain("kind");
    expect(props("fetch")).toEqual(expect.arrayContaining(["id", "ids"]));
    const remember = tools.find((t) => t.name === "remember");
    expect(remember?.description).toMatch(/removed before anything is saved/);
    expect(JSON.stringify(remember?.inputSchema)).toMatch(/pitfall \(a mistake or trap/);
  });

  it("remembers with a kind, removes secrets and points to similar entries", async () => {
    const { call } = await connect(ines());
    const first = await call("remember", {
      title: "Deploy steps",
      content: "Run make deploy, then check [[Handbook]].",
      kind: "howto",
    });
    expect(first.structuredContent).toMatchObject({
      kind: "howto",
      redacted: 0,
      similar: [],
      outcome: "created",
    });
    ids.deploy = (first.structuredContent as { id: string }).id;

    const second = await call("remember", {
      title: "Deploy steps for staging",
      content: `Staging uses ${token} as the deploy token.`,
      kind: "howto",
    });
    expect(second.isError).toBeFalsy();
    expect(second.structuredContent).toMatchObject({
      redacted: 1,
      similar: [{ id: ids.deploy, title: "Deploy steps" }],
    });
    expect(text(second)).toMatch(/Removed 1 secret .* not stored\./);
    expect(text(second)).toContain(
      `Similar entries exist: "Deploy steps" (id: ${ids.deploy}). If this belongs to one of them, update it with its id and forget this one.`,
    );
    ids.staging = (second.structuredContent as { id: string }).id;
    const audit = await lastAudit();
    // Counts only: kind and redactions would say what the entry is about.
    expect(audit?.metadata).toMatchObject({ similarCount: 1, private: true, client: "Claude" });
    expect(audit?.metadata).not.toHaveProperty("kind");
    expect(audit?.metadata).not.toHaveProperty("redacted");
    expect(JSON.stringify(audit)).not.toMatch(/Deploy|ghp_/);
    const [row] = await handle.db.select().from(page).where(eq(page.id, ids.staging));
    expect(row?.contentMarkdown).not.toContain(token);

    // Updating without a kind keeps it.
    const updated = await call("remember", {
      id: ids.staging,
      title: "Deploy steps for staging",
      content: "Ask Jonas.",
    });
    expect(updated.structuredContent).toMatchObject({ kind: "howto", outcome: "updated", similar: [] });

    const empty = await call("remember", { title: "Keys", content: `<private>${token}</private>` });
    expect(empty.isError).toBe(true);
    expect(text(empty)).toMatch(/Nothing is left to remember/);
  });

  it("shows kind, size and age in the index, filters it, and explains bad combinations", async () => {
    const { call } = await connect(ines());
    await call("remember", {
      title: "Prefers tables",
      content: "Tables for comparisons.",
      kind: "preference",
    });
    const index = await call("recall");
    const structured = index.structuredContent as Recall;
    expect(structured.around).toBeNull();
    expect(structured.memories.find((m) => m.id === ids.deploy)).toMatchObject({
      kind: "howto",
      anchor: false,
    });
    expect(text(index)).toMatch(
      new RegExp(
        `- \\[howto\\] Deploy steps \\(id: ${ids.deploy}, today via Claude, ~\\d+ tokens\\): Run make deploy`,
      ),
    );
    const howtos = (await call("recall", { kind: "howto" })).structuredContent as Recall;
    expect(howtos.memories.map((m) => m.kind)).toEqual(["howto", "howto"]);
    expect(howtos.total).toBe(2);
    const past = await call("recall", { since: "2000-01-01", until: "2000-01-31" });
    expect(text(past)).toMatch(
      /^No memory entries match \(updated since 2000-01-01, updated before 2000-02-01\)/,
    );
    const today = new Date().toISOString().slice(0, 10);
    expect((await call("recall", { since: today })).structuredContent).toMatchObject({ total: 3 });

    for (const [args, message] of [
      [{ query: "deploy", around: ids.deploy }, /cannot be combined with around, kind, tag, since or until/],
      [{ query: "deploy", kind: "howto" }, /cannot be combined/],
      [{ around: ids.deploy, since: "2026-01-01" }, /around already picks the time/],
      [{ before: 2 }, /before and after only work with around/],
      [{ since: "2026-12-05", until: "2026-12-01" }, /since must be earlier than until/],
      [{ since: "last week" }, /ISO date/],
    ] as const) {
      const result = await call("recall", args);
      expect(result.isError, JSON.stringify(args)).toBe(true);
      expect(text(result)).toMatch(message);
    }
  });

  it("shows a timeline around an entry, oldest first, with the entry marked", async () => {
    const { call } = await connect(ines());
    const created: string[] = [];
    for (const n of [1, 2, 3, 4]) {
      const result = await call("remember", {
        title: `Atlas week ${n}`,
        content: `Week ${n} notes.`,
        kind: "status",
      });
      const id = (result.structuredContent as { id: string }).id;
      await handle.db
        .update(page)
        .set({ createdAt: new Date(`2021-03-0${n}T09:00:00Z`) })
        .where(eq(page.id, id));
      created.push(id);
    }
    const result = await call("recall", { around: `${BASE}/pages/${created[1]}`, before: 1, after: 1 });
    expect(result.isError).toBeFalsy();
    const timeline = result.structuredContent as Recall;
    expect(timeline.around).toBe(created[1]);
    expect(timeline.memories.map((m) => [m.title, m.anchor])).toEqual([
      ["Atlas week 1", false],
      ["Atlas week 2", true],
      ["Atlas week 3", false],
    ]);
    expect(text(result)).toMatch(/Memory timeline around "Atlas week 2": 1 entry before and 1 after it/);
    expect(text(result)).toContain(`- → [status] Atlas week 2 (id: ${created[1]}, created 2021-03-02`);
    const edge = (await call("recall", { around: created[0] })).structuredContent as Recall;
    expect(edge.memories.map((m) => m.title)).toEqual([
      "Atlas week 1",
      "Atlas week 2",
      "Atlas week 3",
      "Atlas week 4",
    ]);
    const notMemory = await call("recall", { around: handbookPageId });
    expect(notMemory.isError).toBe(true);
    expect(text(notMemory)).toMatch(/Memory not found/);
  });

  it("reads several pages in one fetch, checking each one, and counts memory reads", async () => {
    const { call } = await connect(ines());
    const before = await handle.db.select().from(page).where(eq(page.id, ids.deploy));
    const versionsBefore = (
      await handle.db.select().from(pageVersion).where(eq(pageVersion.pageId, ids.deploy))
    ).length;
    const batch = await call("fetch", {
      ids: [ids.deploy, ids.staging, handbookPageId, secretPageId, "nope123"],
    });
    expect(batch.isError).toBeFalsy();
    const structured = batch.structuredContent as {
      id?: string;
      pages: Array<{ id: string; metadata: { memory: boolean } }>;
      missing: Array<{ ref: string; error: string }>;
    };
    expect(structured.id).toBeUndefined();
    expect(structured.pages.map((p) => p.id)).toEqual([ids.deploy, ids.staging, handbookPageId]);
    expect(structured.missing.map((m) => m.ref)).toEqual([secretPageId, "nope123"]);
    // A page in a space Ines cannot see reads exactly like one that does not exist.
    expect(structured.missing[0]?.error.replace(secretPageId, "X")).toBe(
      structured.missing[1]?.error.replace("nope123", "X"),
    );
    expect(text(batch)).toMatch(/^3 pages read, 2 could not be read:/);
    expect(text(batch)).toContain("# Deploy steps");
    expect(text(batch)).toContain("Your memory (private: only the person can see it), kind: howto");
    const audit = await lastAudit();
    expect(audit).toMatchObject({ action: "ai.fetch", targetId: null });
    expect(audit?.metadata).toMatchObject({ resultCount: 3, missingCount: 2, private: true, outcome: "ok" });

    // Reads are counted without touching the entry itself.
    const [after] = await handle.db.select().from(page).where(eq(page.id, ids.deploy));
    expect(after).toMatchObject({
      memoryReadCount: 1,
      version: before[0]?.version,
      updatedAt: before[0]?.updatedAt,
    });
    expect(
      (await handle.db.select().from(pageVersion).where(eq(pageVersion.pageId, ids.deploy))).length,
    ).toBe(versionsBefore);
    const [handbook] = await handle.db.select().from(page).where(eq(page.id, handbookPageId));
    expect(handbook?.memoryReadCount).toBe(0);
    // The single-page form keeps its shape, and counts too; the index does not.
    const single = await call("fetch", { id: ids.deploy });
    expect(single.structuredContent).toMatchObject({ id: ids.deploy, metadata: { memory: true } });
    expect(Object.keys(single.structuredContent ?? {})).not.toContain("pages");
    await call("recall");
    const [again] = await handle.db.select().from(page).where(eq(page.id, ids.deploy));
    expect(again?.memoryReadCount).toBe(2);

    expect((await call("fetch", {})).isError).toBe(true);
    const nothing = await call("fetch", { ids: [secretPageId, "nope123"] });
    expect(nothing.isError).toBe(true);
    expect(text(nothing)).toMatch(/No page "nope123" exists/);
    expect((await call("fetch", { ids: Array.from({ length: 11 }, (_, i) => `p${i}`) })).isError).toBe(true);
  });

  it("keeps kinds, timelines and reads of a memory away from everyone else", async () => {
    // With their own memory on, so recall answers from the data rather than the opt-in notice.
    await setPersonalMemory("u_mara", true);
    await setPersonalMemory("u_jonas", true);
    for (const other of [
      person("u_mara", "owner", "oauth", [...ALL_SCOPES], "Claude"),
      person("u_jonas", "admin", "api_key", [...ALL_SCOPES], "Langdock"),
    ]) {
      const { call } = await connect(other);
      const batch = await call("fetch", { ids: [ids.deploy, handbookPageId] });
      expect((batch.structuredContent as { pages: { id: string }[] }).pages.map((p) => p.id)).toEqual([
        handbookPageId,
      ]);
      const timeline = await call("recall", { around: ids.deploy });
      expect(timeline.isError).toBe(true);
      const index = await call("recall", { kind: "howto" });
      expect(JSON.stringify(index)).not.toMatch(new RegExp(`${ids.deploy}|Deploy steps`));
      const merged = await call("remember", { id: ids.deploy, title: "x", content: "x", kind: "pitfall" });
      expect(merged.isError).toBe(true);
    }
    const [row] = await handle.db.select().from(page).where(eq(page.id, ids.deploy));
    expect(row).toMatchObject({ memoryKind: "howto", memoryReadCount: 2 });
  });

  it("reads a page once when asked for by id and URL, and reports refs beyond the limit", async () => {
    const { call } = await connect(ines());
    type Batch = { pages: Array<{ id: string }>; missing: Array<{ ref: string; error: string }> };
    const same = await call("fetch", { ids: [handbookPageId, `${BASE}/pages/${handbookPageId}`] });
    expect((same.structuredContent as Batch).pages.map((p) => p.id)).toEqual([handbookPageId]);
    expect((same.structuredContent as Batch).missing).toEqual([]);

    const tenMore = Array.from({ length: 10 }, (_, i) => `gone${i}`);
    const over = await call("fetch", { id: handbookPageId, ids: tenMore });
    const batch = over.structuredContent as Batch;
    expect(batch.pages.map((p) => p.id)).toEqual([handbookPageId]);
    expect(batch.missing).toHaveLength(10);
    expect(batch.missing.at(-1)).toEqual({
      ref: "gone9",
      error: 'Not read: at most 10 pages per call. Fetch "gone9" in another call.',
    });
  });

  it("keeps memory ids and unparsed refs out of the fetch audit", async () => {
    const { call } = await connect(ines());
    const bad = "not a ref: my password is hunter2";
    const batch = await call("fetch", { ids: [ids.deploy, handbookPageId, bad] });
    expect((batch.structuredContent as { missing: { ref: string }[] }).missing.map((m) => m.ref)).toEqual([
      bad,
    ]);
    const privateAudit = await lastAudit();
    expect(privateAudit?.metadata).toMatchObject({
      count: 2,
      rejectedCount: 1,
      resultCount: 2,
      private: true,
    });
    expect(JSON.stringify(privateAudit)).not.toMatch(new RegExp(`${ids.deploy}|${handbookPageId}|hunter2`));

    await call("fetch", { ids: [handbookPageId, bad] });
    const sharedAudit = await lastAudit();
    expect(sharedAudit?.metadata).toMatchObject({ refs: [handbookPageId], rejectedCount: 1 });
    expect(JSON.stringify(sharedAudit)).not.toContain("hunter2");

    await call("fetch", { id: ids.deploy });
    expect(JSON.stringify(await lastAudit())).not.toContain(ids.deploy);
    await call("fetch", { id: handbookPageId });
    expect(await lastAudit()).toMatchObject({ targetId: handbookPageId, metadata: { ref: handbookPageId } });
    const unparsed = await call("fetch", { id: bad });
    expect(unparsed.isError).toBe(true);
    // A failed call may have aimed at a private note: with the notes scope it keeps no ref.
    expect((await lastAudit())?.metadata).toMatchObject({ outcome: "invalid" });
    expect((await lastAudit())?.metadata).not.toHaveProperty("ref");
    expect(JSON.stringify(await lastAudit())).not.toContain("hunter2");
    await call("fetch", { id: otherId(ids.deploy) });
    expect((await lastAudit())?.metadata).toMatchObject({ outcome: "not_found" });
    expect((await lastAudit())?.metadata).not.toHaveProperty("ref");
    // Without the notes scope nothing private is reachable, so a failed fetch keeps its ref for admins.
    const wikiOnly = await connect(ines(["wiki:read"]));
    const missingId = otherId(handbookPageId);
    await wikiOnly.call("fetch", { id: missingId });
    expect((await lastAudit())?.metadata).toMatchObject({ ref: missingId, outcome: "not_found" });
  });

  it("removes secrets from AI edits of a memory and says so", async () => {
    const { call } = await connect(ines());
    const edit = await call("update_page", {
      id: ids.deploy,
      mode: "append",
      markdown: `Registry login: ${token}`,
    });
    expect(edit.isError).toBeFalsy();
    expect(text(edit)).toMatch(/Removed 1 secret .* not stored\./);
    expect((await lastAudit())?.metadata).toMatchObject({ private: true });
    expect((await lastAudit())?.metadata).not.toHaveProperty("redacted");
    expect((await lastAudit())?.metadata).not.toHaveProperty("ref");
    const [row] = await handle.db.select().from(page).where(eq(page.id, ids.deploy));
    expect(row?.contentMarkdown).not.toContain(token);
    expect(row?.contentMarkdown).toMatch(/Registry login: \\?\[redacted\\?\]/);
  });
});

describe("AI per space and page restrictions over MCP", () => {
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const { db } = handle;
    for (const [key, name, aiAccess] of [
      ["reference", "Reference", "read"],
      ["policies", "Policies", "propose"],
      ["vault", "Vault", "off"],
    ] as const) {
      ids[key] = (await createSpace(db, owner, { name, aiAccess })).id;
      ids[`${key}Page`] = (
        await createPage(db, owner, {
          spaceId: ids[key] as string,
          title: `${name} page`,
          markdown: "Kestrel.",
        })
      ).id;
    }
    const pay = await createPage(db, owner, {
      spaceId: ids.reference as string,
      title: "Pay",
      markdown: "Kestrel pay.",
    });
    ids.pay = pay.id;
    await setPageRestrictions(db, owner, pay.id, { view: [{ type: "user", id: "u_mara" }], edit: [] });
    await indexEverything();
    await setAi({ aiWriteEnabled: true, aiWriteReview: false });
  });

  it("lists what the client may do per space and leaves out spaces with AI access off", async () => {
    const { call } = await connect(ines());
    const result = await call("list_spaces");
    const spaces = (result.structuredContent as { spaces: { name: string; aiWrite: string }[] }).spaces;
    const modes = Object.fromEntries(spaces.map((s) => [s.name, s.aiWrite]));
    expect(modes).toMatchObject({ People: "direct", Reference: "none", Policies: "proposal" });
    expect(modes.Vault).toBeUndefined();
    expect(text(result)).toMatch(/Reference .*read only/);

    const vault = await call("fetch", { id: ids.vaultPage });
    expect(vault.isError).toBe(true);
    expect(text(vault)).toMatch(/AI access to this space is turned off/);
    expect((await lastAudit())?.metadata).toMatchObject({ outcome: "space_ai_off" });
  });

  it("refuses writes in read-only spaces and proposes them where the space wants approval", async () => {
    const { call } = await connect(ines());
    const denied = await call("create_page", { space: "Reference", title: "X", markdown: "x" });
    expect(denied.isError).toBe(true);
    expect(text(denied)).toMatch(/may read this space but not change it/);
    expect((await lastAudit())?.metadata).toMatchObject({ outcome: "space_ai_read_only" });

    const proposed = await call("update_page", { id: ids.policiesPage, mode: "append", markdown: "More." });
    expect(proposed.structuredContent).toMatchObject({ status: "awaiting_approval", id: ids.policiesPage });
    const direct = await call("update_page", { id: handbookPageId, mode: "append", markdown: "Direct." });
    expect(direct.structuredContent).toMatchObject({ status: "done" });
  });

  it("keeps a connection to its allowed spaces", async () => {
    const limited = { ...ines(), spaceIds: [ids.policies as string] } satisfies Principal;
    const { call } = await connect(limited);
    const names = (
      (await call("list_spaces")).structuredContent as { spaces: { name: string; kind?: string }[] }
    ).spaces.map((s) => s.name);
    expect(names).toContain("Policies");
    expect(names).not.toContain("People");
    const other = await call("fetch", { id: handbookPageId });
    expect(text(other)).toMatch(/limited to other spaces/);
    expect((await lastAudit())?.metadata).toMatchObject({ outcome: "credential_spaces" });
  });

  it("treats a restricted page like a missing one, in fetch and search", async () => {
    const { call } = await connect(ines());
    const hidden = await call("fetch", { id: ids.pay });
    const missing = await call("fetch", { id: "nope123" });
    expect(text(hidden).replace(ids.pay as string, "X")).toBe(text(missing).replace("nope123", "X"));
    const found = await call("search", { query: "kestrel pay", scope: "wiki" });
    expect(JSON.stringify(found.structuredContent)).not.toContain(ids.pay);
    const asOwner = await connect({ ...owner, via: "oauth", client: "Claude" });
    expect((await asOwner.call("fetch", { id: ids.pay })).isError).toBeFalsy();
  });
});

describe("memory privacy over MCP", () => {
  const inesInApp = person("u_ines", "editor", "session", [...ALL_SCOPES]);

  it("never shows an entry the person hid from AI, on any tool, with the not-found of a missing page", async () => {
    await setAi({ aiAccessEnabled: true, aiWriteEnabled: true, aiWriteReview: false, aiMemoryEnabled: true });
    const { call } = await connect(ines());
    const hiddenId = (
      (await call("remember", { title: "Quokka plan", content: "Quokka migration details." }))
        .structuredContent as {
        id: string;
      }
    ).id;
    const visibleId = (
      (await call("remember", { title: "Quokka notes", content: "Quokka is the code name." }))
        .structuredContent as {
        id: string;
      }
    ).id;
    await updateMemory(handle.db, inesInApp, hiddenId, { hiddenFromAi: true });
    await indexEverything();

    const notHidden = (value: unknown) =>
      expect(JSON.stringify(value)).not.toMatch(new RegExp(`${hiddenId}|Quokka plan`));
    const index = await call("recall");
    notHidden(index);
    expect(JSON.stringify(index)).toContain(visibleId);
    const recallSearch = await call("recall", { query: "Quokka migration" });
    notHidden(recallSearch.structuredContent);
    const search = await call("search", { query: "Quokka migration" });
    notHidden(search.structuredContent);
    expect(JSON.stringify(search.structuredContent)).toContain(visibleId);
    notHidden((await call("recent_changes", {})).structuredContent);

    const fetched = await call("fetch", { id: hiddenId });
    const missing = await call("fetch", { id: "nope123" });
    expect(text(fetched).replace(hiddenId, "X")).toBe(text(missing).replace("nope123", "X"));
    const batch = await call("fetch", { ids: [hiddenId, visibleId] });
    expect((batch.structuredContent as { pages: { id: string }[] }).pages.map((p) => p.id)).toEqual([
      visibleId,
    ]);

    for (const [tool, args] of [
      ["recall", { around: hiddenId }],
      ["remember", { id: hiddenId, title: "Quokka plan", content: "x" }],
      ["update_page", { id: hiddenId, mode: "append", markdown: "x" }],
      ["forget", { id: hiddenId }],
    ] as const) {
      const result = await call(tool, args);
      expect(result.isError, tool).toBe(true);
      expect(text(result), tool).toMatch(/No page|not found|No memory/i);
    }
    // The same title creates a new entry instead of merging into the hidden one.
    const again = await call("remember", { title: "Quokka plan", content: "New text." });
    expect(again.structuredContent).toMatchObject({ outcome: "created" });
    expect((again.structuredContent as { id: string }).id).not.toBe(hiddenId);
    const [row] = await handle.db.select().from(page).where(eq(page.id, hiddenId));
    expect(row).toMatchObject({ deletedAt: null, memoryReadCount: 0 });
    expect(row?.contentMarkdown.trim()).toBe("Quokka migration details.");
  });

  it("shows no memory entry on any tool while the person turned memory off; private notes stay", async () => {
    const { call } = await connect(ines());
    const entryId = (
      (await call("remember", { title: "Wombat routine", content: "Wombat walks at dawn." }))
        .structuredContent as { id: string }
    ).id;
    const noteId = (
      (await call("create_page", { space: "private", title: "Wombat note", markdown: "Wombat note text." }))
        .structuredContent as { id: string }
    ).id;
    await indexEverything();
    await setPersonalMemory("u_ines", false);
    try {
      const off = await connect(ines());
      const noEntry = (value: unknown) => expect(JSON.stringify(value)).not.toContain(entryId);
      const recall = await off.call("recall");
      expect(recall.structuredContent).toMatchObject({ memoryEnabled: false, total: 0 });
      expect(text(recall)).toMatch(/turned AI memory off/);
      const recallSearch = await off.call("recall", { query: "Wombat" });
      noEntry(recallSearch.structuredContent);
      expect(JSON.stringify(recallSearch.structuredContent)).toContain(noteId);
      expect(text(recallSearch)).toMatch(/only their other private notes were searched/);
      for (const [tool, args] of [
        ["search", { query: "Wombat", scope: "private" }],
        ["list_pages", { space: "private" }],
        ["recent_changes", { scope: "memory" }],
        ["recent_changes", {}],
      ] as const) {
        noEntry((await off.call(tool, args)).structuredContent);
      }
      const fetched = await off.call("fetch", { id: entryId });
      const missing = await off.call("fetch", { id: "nope123" });
      expect(text(fetched).replace(entryId, "X")).toBe(text(missing).replace("nope123", "X"));
      expect((await off.call("fetch", { id: noteId })).isError).toBeFalsy();
      const [row] = await handle.db.select().from(page).where(eq(page.id, entryId));
      expect(row?.memoryReadCount).toBe(0);
    } finally {
      await setPersonalMemory("u_ines", true);
    }
    await call("forget", { id: entryId });
  });

  it("asks the person to turn memory on while they have not decided", async () => {
    const { client, call } = await connect(person("u_theo", "viewer", "oauth", [...ALL_SCOPES], "Claude"));
    expect(client.getInstructions()).toContain(`Memory is not turned on for`);
    expect(client.getInstructions()).toContain(`${BASE}/memory`);
    const recall = await call("recall");
    expect(recall.isError).toBeFalsy();
    expect(text(recall)).toMatch(/not turned on/);
    expect(text(recall)).toContain(`${BASE}/memory`);
    expect(recall.structuredContent).toMatchObject({ memoryEnabled: false, memories: [] });
    const remember = await call("remember", { title: "Likes tea", content: "Tea." });
    expect(remember.isError).toBe(true);
    expect(text(remember)).toMatch(/Nothing was stored/);
    expect(text(remember)).toContain(`${BASE}/memory`);
    expect((await lastAudit())?.metadata).toMatchObject({ outcome: "memory_undecided", client: "Claude" });
  });

  it("stores tags and expiry, shows the handoff, pins and tags in recall, and provenance in fetch", async () => {
    const { call, client } = await connect(ines());
    const instructions = client.getInstructions() ?? "";
    expect(instructions).toMatch(/kind handoff/);
    expect(instructions).toMatch(/Never remember special categories/);
    const saved = await call("remember", {
      title: "Handoff: Quokka rollout",
      content: "Done: plan. Learned: staging is slow. Next: rollout.",
      kind: "handoff",
      tags: ["Quokka", "#ops"],
    });
    expect(saved.structuredContent).toMatchObject({
      outcome: "created",
      kind: "handoff",
      tags: ["quokka", "ops"],
    });
    const handoffId = (saved.structuredContent as { id: string }).id;
    expect((saved.structuredContent as { expiresAt: string }).expiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(text(saved)).toMatch(/#quokka #ops\. Expires \d{4}-\d{2}-\d{2}\./);
    const audit = await lastAudit();
    expect(audit?.metadata).toMatchObject({ client: "Claude", private: true });
    for (const key of ["kind", "tagCount", "expires"]) expect(audit?.metadata).not.toHaveProperty(key);
    expect(JSON.stringify(audit)).not.toMatch(/quokka|Handoff:/i);

    const short = await call("remember", {
      title: "Quokka standup",
      content: "Daily at 9.",
      expires_in_days: 3,
    });
    expect((short.structuredContent as { expiresAt: string | null }).expiresAt).not.toBeNull();
    const pinnedId = (short.structuredContent as { id: string }).id;
    await updateMemory(handle.db, inesInApp, pinnedId, { pinned: true });

    const recall = await call("recall");
    const structured = recall.structuredContent as {
      handoff: { id: string } | null;
      tagsInUse: { tag: string; count: number }[];
      memories: { id: string; pinned: boolean }[];
    };
    expect(structured.handoff?.id).toBe(handoffId);
    expect(structured.tagsInUse).toEqual(expect.arrayContaining([{ tag: "quokka", count: 1 }]));
    expect(structured.memories[0]).toMatchObject({ id: pinnedId, pinned: true });
    expect(text(recall)).toMatch(
      /Latest handoff \(continue from here\):\n- \[handoff\] Handoff: Quokka rollout #quokka #ops/,
    );
    expect((await call("recall", { tag: "ops" })).structuredContent).toMatchObject({ total: 1 });
    expect((await call("recall", { query: "x", tag: "ops" })).isError).toBe(true);

    await editPage(handle.db, inesInApp, handoffId, { mode: "append", markdown: "Ines added this." });
    const fetched = await call("fetch", { id: handoffId });
    expect(fetched.structuredContent).toMatchObject({
      metadata: { createdVia: "Claude", updatedVia: null, aiEditedVia: "Claude" },
    });
    expect(text(fetched)).toMatch(/AI-written: last by Claude on \d{4}-\d{2}-\d{2}/);
    expect(text(fetched)).toMatch(/kind: handoff, tags: quokka, ops, expires \d{4}-\d{2}-\d{2}/);
  });
});
