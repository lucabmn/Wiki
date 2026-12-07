import type { Auth } from "@octavo/auth";
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { member, memberSettings, organization, page, space, user } from "@octavo/db/schema";
import { createRouterClient } from "@orpc/server";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { ApiContext } from "./context.ts";
import { router } from "./router.ts";

const ORG = "org_fern";
const DAY = 86_400_000;
let handle: DatabaseHandle;
/** Distinct timestamps for audit rows whose order a test checks. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 3));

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
  // AI memory is opt-in; Ines turned it on.
  await db.insert(memberSettings).values({ organizationId: ORG, userId: "u_ines", aiMemoryEnabled: true });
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
    expect(await key.notes.settings()).toMatchObject({
      aiMemoryEnabled: false,
      workspaceAiMemoryEnabled: true,
      choice: "off",
    });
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

  it("lists kinds, links, sizes and counts, previews the AI index, and sets kinds from the app only", async () => {
    const key = withKey("oct_notes");
    const tone = await key.notes.remember({
      title: "Answer tone",
      markdown: "Calm and short. See [[Expense policy]].",
      kind: "preference",
    });
    expect(tone).toMatchObject({
      outcome: "created",
      redacted: 0,
      similar: [],
      page: { memoryKind: "preference" },
    });
    const secret = `sk-ant-api03-${"x1".repeat(24)}`;
    const reports = await key.notes.remember({
      title: "Answer tone for reports",
      markdown: `Formal. api_key: ${secret}`,
    });
    expect(reports).toMatchObject({
      redacted: 1,
      similar: [{ id: tone.page.id, title: "Answer tone" }],
      page: { memoryKind: null },
    });
    expect(reports.page.contentMarkdown).not.toContain(secret);

    const ines = as("u_ines");
    const list = await ines.notes.memories({ q: "answer tone" });
    expect(list.kinds).toMatchObject({ preference: 1, untyped: 1, decision: 0 });
    const byId = Object.fromEntries(list.items.map((m) => [m.id, m]));
    expect(byId[tone.page.id]).toMatchObject({
      kind: "preference",
      firstLine: "Calm and short. See Expense policy.",
      links: [{ id: wikiPageId, title: "Expense policy", isPrivate: false, isMemory: false }],
      linkCount: 1,
      readCount: 0,
      lastReadAt: null,
      updatedVia: "Langdock",
    });
    expect(byId[tone.page.id]?.tokens).toBeGreaterThan(5);
    // The kind filter narrows the items, not the chip counts.
    const prefs = await ines.notes.memories({ q: "answer tone", kind: "preference" });
    expect(prefs.items.map((m) => m.id)).toEqual([tone.page.id]);
    expect(prefs.kinds).toEqual(list.kinds);
    expect((await ines.notes.memories({ kind: "untyped", q: "answer" })).items.map((m) => m.id)).toEqual([
      reports.page.id,
    ]);

    const preview = await ines.notes.memoryIndex();
    expect(preview.text).toContain(`- [preference] Answer tone (id: ${tone.page.id}, today via Langdock, ~`);
    expect(preview.tokens).toBe(Math.ceil(preview.text.length / 4));
    expect(preview.total).toBe(2);
    expect((await ines.notes.memoryIndex({ kind: "preference" })).text).toContain("(kind preference)");

    expect(await ines.notes.setMemoryKind({ id: reports.page.id, kind: "decision" })).toEqual({
      id: reports.page.id,
      kind: "decision",
    });
    await expect(key.notes.setMemoryKind({ id: reports.page.id, kind: null })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    for (const other of [as("u_mara"), as("u_jonas")]) {
      await expect(other.notes.setMemoryKind({ id: reports.page.id, kind: null })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      const theirs = await other.notes.memories();
      expect(theirs.total).toBe(0);
      expect(Object.values(theirs.kinds).every((n) => n === 0)).toBe(true);
      // They have not turned memory on: AI clients would see no entries, and the preview says why.
      expect(await other.notes.memoryIndex()).toMatchObject({
        total: 0,
        memoryEnabled: false,
        text: expect.stringMatching(/not turned on/),
      });
    }
    expect((await ines.notes.memories({ kind: "decision" })).items.map((m) => m.id)).toEqual([
      reports.page.id,
    ]);
    await key.notes.forget({ id: tone.page.id });
    await key.notes.forget({ id: reports.page.id });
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

describe("memory privacy API", () => {
  let entryId = "";

  it("keeps the person's controls, export, erase, access log, import and live signal to their own session", async () => {
    const key = withKey("oct_notes");
    entryId = (await key.notes.remember({ title: "API privacy", markdown: "Kept.", tags: ["Api"] })).page.id;
    const ines = as("u_ines");

    // AI clients (API keys) get none of these.
    for (const call of [
      () => key.notes.updateMemory({ id: entryId, pinned: true }),
      () => key.notes.memoryVersion(),
      () => key.notes.exportMemory(),
      () => key.notes.eraseAllMemory({ confirm: "DELETE MY AI MEMORY" }),
      () => key.notes.memoryAccessLog(),
      () => key.notes.previewImport({ text: "x" }),
      () => key.notes.commitImport({ entries: [{ content: "x" }] }),
      () => key.inbox.notices(),
    ]) {
      await expect(call()).rejects.toMatchObject({ code: expect.stringMatching(/FORBIDDEN|UNAUTHORIZED/) });
    }

    // Owners and admins never reach another person's memory.
    for (const other of [as("u_mara"), as("u_jonas")]) {
      await expect(other.notes.updateMemory({ id: entryId, hiddenFromAi: true })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      expect(JSON.stringify(await other.notes.exportMemory())).not.toContain(entryId);
      expect((await other.notes.memoryVersion()).latestId).not.toBe(entryId);
      expect((await other.notes.memoryAccessLog()).items).toEqual([]);
      expect((await other.inbox.notices()).items).toEqual([]);
    }

    expect(
      await ines.notes.updateMemory({ id: entryId, pinned: true, tags: ["API", "privacy"] }),
    ).toMatchObject({
      pinned: true,
      tags: ["api", "privacy"],
    });
    const listed = await ines.notes.memories({ pinned: true });
    expect(listed.items.map((m) => m.id)).toEqual([entryId]);
    expect((await ines.notes.memories()).tags).toEqual(expect.arrayContaining([{ tag: "api", count: 1 }]));
    expect((await ines.notes.memoryIndex()).text).toMatch(/Pinned by the person/);
    expect(await ines.notes.memoryVersion()).toMatchObject({ latestId: entryId });
    const notices = await ines.inbox.notices();
    expect(notices.items[0]?.title).toMatch(/^Langdock remembered/);
    expect(await ines.inbox.unreadCount()).toEqual({ count: notices.items.length });
    expect((await ines.inbox.markRead()).updated).toBe(notices.items.length);
    // The API key's memory calls are in the person's own access log, counts only.
    const log = (await ines.notes.memoryAccessLog()).items;
    expect(log.map((i) => [i.action, i.client])).toContainEqual(["remember", "Langdock"]);
    expect(JSON.stringify(log)).not.toMatch(/API privacy|Kept\./);

    const preview = await ines.notes.previewImport({ text: "- Prefers tea\n- Lives in Lund" });
    expect(preview.candidates.map((c) => c.title)).toEqual(["Prefers tea", "Lives in Lund"]);
    const imported = await ines.notes.commitImport({
      entries: preview.candidates.map((c) => ({ content: c.content })),
    });
    expect(imported.created).toHaveLength(2);

    const exported = await ines.notes.exportMemory({ format: "json", part: 1 });
    expect(exported.content).toContain(entryId);
    expect(exported.entries).toBe(exported.totalEntries);
  });

  it("exposes the tri-state, retention and notices settings, and the workspace defaults", async () => {
    expect(await as("u_jonas").notes.settings()).toMatchObject({
      choice: "undecided",
      aiMemoryEnabled: false,
      workspaceDefault: "ask",
    });
    expect((await as("u_jonas").integration.status()).personalMemoryChoice).toBe("undecided");
    expect(await as("u_ines").notes.updateSettings({ retentionMonths: 12, notices: false })).toMatchObject({
      choice: "on",
      retentionMonths: 12,
      notices: false,
      effectiveRetentionMonths: 12,
    });
    await expect(as("u_ines").notes.updateSettings({ retentionMonths: 5 })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    const workspace = await as("u_mara").workspace.update({
      aiMemoryDefault: "on",
      memoryRetentionMaxMonths: 6,
    });
    expect(workspace).toMatchObject({ aiMemoryDefault: "on", memoryRetentionMaxMonths: 6 });
    expect(await as("u_jonas").notes.settings()).toMatchObject({
      choice: "undecided",
      aiMemoryEnabled: true,
    });
    expect(await as("u_ines").notes.settings()).toMatchObject({ effectiveRetentionMonths: 6 });
    await expect(as("u_ines").workspace.update({ aiMemoryDefault: "on" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await as("u_mara").workspace.update({ aiMemoryDefault: "ask", memoryRetentionMaxMonths: null });
    await as("u_ines").notes.updateSettings({ retentionMonths: null, notices: true });
  });

  it("previews a lower workspace retention cap and tells the people it affects", async () => {
    const old = await withKey("oct_notes").notes.remember({ title: "Old cap entry", markdown: "Old." });
    await handle.db
      .update(page)
      .set({ updatedAt: new Date(Date.now() - 250 * DAY), memoryReadAt: null })
      .where(eq(page.id, old.page.id));
    const mara = as("u_mara");
    expect(await mara.workspace.retentionCapPreview({ memoryRetentionMaxMonths: 6 })).toEqual({
      people: 1,
      entries: 1,
      deleteOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    expect(await mara.workspace.retentionCapPreview({ memoryRetentionMaxMonths: 12 })).toMatchObject({
      people: 0,
      entries: 0,
    });
    await expect(
      as("u_ines").workspace.retentionCapPreview({ memoryRetentionMaxMonths: 6 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await mara.workspace.update({ memoryRetentionMaxMonths: 6 });
    const [notice] = (await as("u_ines").inbox.notices()).items;
    expect(notice).toMatchObject({
      kind: "memory.retention_cap",
      count: 1,
      link: "/memory",
      title: expect.stringMatching(
        /^1 memory entry will be deleted on \d{4}-\d{2}-\d{2} under the workspace limit\. Until then you can restore it from the trash\.$/,
      ),
    });
    expect(JSON.stringify(notice)).not.toContain("Old cap entry");
    expect((await mara.inbox.notices()).items).toEqual([]);
    // Already due under the new cap: saving it again tells nobody twice about the same entries.
    expect(await mara.workspace.retentionCapPreview({ memoryRetentionMaxMonths: 6 })).toMatchObject({
      entries: 0,
    });
    await mara.workspace.update({ memoryRetentionMaxMonths: null });
  });

  it("erases all memory only with the confirmation", async () => {
    const ines = as("u_ines");
    await expect(ines.notes.eraseAllMemory({ confirm: "yes" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    const result = await ines.notes.eraseAllMemory({ confirm: "DELETE MY AI MEMORY" });
    expect(result.deleted).toBeGreaterThan(0);
    expect((await ines.notes.memories()).total).toBe(0);
    expect((await ines.notes.memoryVersion()).count).toBe(0);
  });
});

describe("REST calls of API keys in the person's AI access log", () => {
  it("lists every read and write of private notes and memory, counts only, and nothing for the wiki", async () => {
    const key = withKey("oct_notes");
    const ines = as("u_ines");
    const note = await key.notes.create({ title: "Salary talk Zebra", markdown: "Ask for Zebra." });
    await tick();
    const memory = await key.notes.remember({ title: "Zebra preference", markdown: "Likes Zebra." });
    await tick();
    const wiki = await as("u_ines").page.create({ spaceId: "s_wiki", title: "Travel", markdown: "Trains." });
    await key.page.get({ id: wiki.id });
    await tick();
    const steps: Array<() => Promise<unknown>> = [
      () => key.page.get({ id: note.id }),
      () => key.notes.tree(),
      () => key.notes.memories({ q: "zebra" }),
      () => key.notes.memoryIndex(),
      () => key.search.query({ q: "Zebra", scope: "private" }),
      () => key.page.edit({ id: note.id, mode: "append", markdown: "More." }),
      () => key.page.trash({ id: note.id }),
      () => key.notes.forget({ id: memory.page.id }),
    ];
    for (const step of steps) {
      await step();
      await tick();
    }
    const log = (await ines.notes.memoryAccessLog({ limit: 10 })).items;
    expect(log.map((i) => [i.action, i.client, i.outcome])).toEqual([
      ["forget", "Langdock", "ok"],
      ["update", "Langdock", "ok"],
      ["update", "Langdock", "ok"],
      ["search", "Langdock", "ok"],
      ["recall_index", "Langdock", "ok"],
      ["recall_search", "Langdock", "ok"],
      ["list", "Langdock", "ok"],
      ["fetch", "Langdock", "ok"],
      ["remember", "Langdock", "ok"],
      ["create", "Langdock", "ok"],
    ]);
    // Admins see that calls happened, never which notes or what they said.
    const audit = JSON.stringify(await as("u_mara").audit.list({ limit: 200 }));
    for (const secret of [note.id, memory.page.id, "Zebra", "Salary"]) expect(audit).not.toContain(secret);
  });

  it("hides memory entries from API keys while memory is off; the person still sees them", async () => {
    const key = withKey("oct_notes");
    const ines = as("u_ines");
    const saved = await key.notes.remember({ title: "Quokka habit", markdown: "Quokka walks." });
    await ines.notes.updateSettings({ aiMemoryEnabled: false });
    try {
      expect((await key.notes.memories()).items).toEqual([]);
      expect(await key.notes.memoryIndex()).toMatchObject({
        total: 0,
        memoryEnabled: false,
        text: expect.stringMatching(/turned AI memory off/),
      });
      await expect(key.page.get({ id: saved.page.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect((await key.search.query({ q: "Quokka", scope: "private" })).hits).toEqual([]);
      expect((await key.notes.tree()).map((p) => p.id)).not.toContain(saved.page.id);
      expect(
        (await key.page.changes({ since: new Date(0), scope: "memory" })).map((p) => p.id),
      ).not.toContain(saved.page.id);
      expect((await ines.notes.memories()).items.map((m) => m.id)).toContain(saved.page.id);
      expect(await ines.notes.memoryIndex()).toMatchObject({ memoryEnabled: false, total: 0 });
    } finally {
      await ines.notes.updateSettings({ aiMemoryEnabled: true });
    }
    expect((await key.notes.memories()).items.map((m) => m.id)).toContain(saved.page.id);
    await key.notes.forget({ id: saved.page.id });
  });
});
