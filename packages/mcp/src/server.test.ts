import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { createPage } from "@octavo/core/pages";
import { ALL_SCOPES, type Principal, type Scope } from "@octavo/core/principal";
import { configureEmbeddings } from "@octavo/core/search/embeddings";
import { processSearchJobs } from "@octavo/core/search/indexer";
import { ensureSearchIndexes } from "@octavo/core/search/setup";
import { createSpace } from "@octavo/core/spaces";
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import {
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
  return {
    client,
    call: async (name: string, args: Record<string, unknown> = {}) =>
      (await client.callTool({ name, arguments: args })) as CallToolResult,
  };
}

const text = (result: CallToolResult) =>
  result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");

const setAi = (values: { aiAccessEnabled?: boolean; aiWriteEnabled?: boolean; aiMemoryEnabled?: boolean }) =>
  handle.db.update(workspaceSettings).set(values).where(eq(workspaceSettings.organizationId, ORG));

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

const ines = (scopes: Scope[] = [...ALL_SCOPES]) => person("u_ines", "editor", "oauth", scopes, "Claude");

describe("octavo MCP server", () => {
  it("lists the tools with annotations and instructions; memory tools only with the notes scope", async () => {
    const { client } = await connect(ines());
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "create_page",
        "fetch",
        "forget",
        "list_pages",
        "list_spaces",
        "recall",
        "recent_changes",
        "remember",
        "search",
        "update_page",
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

  it("creates pages, edits sections and resolves [[links]], as the person via the client", async () => {
    await setAi({ aiWriteEnabled: true });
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
    expect((await off.call("recall")).isError).toBeFalsy();
    expect(off.client.getInstructions()).toMatch(/cannot save or change memories/);

    await setAi({ aiMemoryEnabled: true });
    await setPersonalMemory("u_ines", false);
    const personalOff = await connect(ines());
    const edit = await personalOff.call("update_page", { id: memoryId, mode: "append", markdown: "x" });
    expect(text(edit)).toMatch(/Settings > Profile > AI memory/);
    expect((await lastAudit())?.metadata).toMatchObject({ outcome: "memory_off_person" });
    await setPersonalMemory("u_ines", true);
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
