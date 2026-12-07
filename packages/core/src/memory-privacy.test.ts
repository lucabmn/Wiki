import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import {
  auditLog,
  comment,
  favorite,
  file,
  inboxNotice,
  job,
  member,
  memberSettings,
  organization,
  page,
  pageChunk,
  pageLink,
  pageVersion,
  recentPage,
  searchJob,
  user,
  workspaceSettings,
} from "@octavo/db/schema";
import { and, desc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { appendAudit } from "./audit.ts";
import { createComment } from "./comments.ts";
import { DELETE_BLOBS_JOB } from "./files/cleanup.ts";
import { uploadFile } from "./files/service.ts";
import type { StorageDriver } from "./files/storage.ts";
import { linksOf } from "./links.ts";
import {
  asAiClient,
  countMemoryTags,
  forget,
  getMemorySettings,
  listMemories,
  memoryIndexOf,
  memoryTimeline,
  recordMemoryReads,
  remember,
  resetMemoryUse,
  setMemorySettings,
  similarMemories,
  updateMemory,
} from "./memory.ts";
import {
  ERASE_ALL_CONFIRMATION,
  MAX_IMPORT_ENTRIES,
  MAX_IMPORT_ENTRY_CHARS,
  MEMORY_RETENTION_JOB,
} from "./memory-options.ts";
import {
  commitMemoryImport,
  eraseAllMemory,
  exportMemory,
  type MemoryExportDocument,
  MAX_EXPORT_PART_BYTES,
  memoryAccessLog,
  memoryRetentionJob,
  memoryVersion,
  previewMemoryImport,
  runMemoryRetention,
} from "./memory-privacy.ts";
import {
  countUnreadNotices,
  dismissNotice,
  listNotices,
  markNoticesRead,
  noteMemoryActivity,
} from "./notices.ts";
import {
  changedSince,
  createPage,
  deletePage,
  editPage,
  getPage,
  movePage,
  pageTree,
  recordView,
  restorePage,
  setFavorite,
  trashPage,
  updatePage,
} from "./pages.ts";
import { ALL_SCOPES, type Principal, type Scope, type WorkspaceRole } from "./principal.ts";
import { searchWithMode } from "./search/index.ts";
import { ensurePersonalSpace } from "./spaces.ts";
import { updateWorkspace } from "./workspace.ts";

const ORG = "org_fern";
const DAY = 86_400_000;
let handle: DatabaseHandle;

// Fresh objects each time: the workspace policy is cached per principal object.
const who =
  (userId: string, role: WorkspaceRole, extra: Partial<Principal> = {}) =>
  (): Principal => ({
    userId,
    organizationId: ORG,
    role,
    via: "session",
    scopes: ALL_SCOPES,
    actorLabel: userId,
    ...extra,
  });
const ines = who("u_ines", "editor");
const mara = who("u_mara", "owner");
const jonas = who("u_jonas", "admin");
const theo = who("u_theo", "viewer");
const aiOf = (userId: string, role: WorkspaceRole, client = "Claude", scopes: Scope[] = [...ALL_SCOPES]) =>
  who(userId, role, { via: "oauth", scopes, client, actorLabel: `${userId} via ${client}` })();
const claude = () => aiOf("u_ines", "editor");
const storage: StorageDriver = {
  kind: "fs",
  put: async () => undefined,
  get: async () => null,
  delete: async () => undefined,
};

const db = () => handle.db;
/** Distinct timestamps for rows whose order a test checks. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 3));
const row = async (id: string) => (await db().select().from(page).where(eq(page.id, id)))[0];
const setMember = (userId: string, values: Partial<typeof memberSettings.$inferInsert>) =>
  db()
    .insert(memberSettings)
    .values({ organizationId: ORG, userId, ...values })
    .onConflictDoUpdate({ target: [memberSettings.organizationId, memberSettings.userId], set: values });
const setWorkspace = (values: Partial<typeof workspaceSettings.$inferInsert>) =>
  db().update(workspaceSettings).set(values).where(eq(workspaceSettings.organizationId, ORG));
const age = (id: string, days: number) =>
  db()
    .update(page)
    .set({ updatedAt: new Date(Date.now() - days * DAY), memoryReadAt: null })
    .where(eq(page.id, id));

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const now = new Date();
  for (const [id, name] of [
    ["u_mara", "Mara"],
    ["u_jonas", "Jonas"],
    ["u_ines", "Ines"],
    ["u_theo", "Theo"],
  ] as const) {
    await db()
      .insert(user)
      .values({ id, name, email: `${id}@example.test` });
  }
  await db().insert(organization).values({ id: ORG, name: "Fernhill", slug: "fernhill", createdAt: now });
  await db().insert(workspaceSettings).values({ organizationId: ORG });
  await db()
    .insert(member)
    .values([
      { id: "m1", organizationId: ORG, userId: "u_mara", role: "owner", createdAt: now },
      { id: "m2", organizationId: ORG, userId: "u_jonas", role: "admin", createdAt: now },
      { id: "m3", organizationId: ORG, userId: "u_ines", role: "editor", createdAt: now },
      { id: "m4", organizationId: ORG, userId: "u_theo", role: "viewer", createdAt: now },
    ]);
  await setMember("u_ines", { aiMemoryEnabled: true });
  await setMember("u_mara", { aiMemoryEnabled: true });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("AI memory is opt-in", () => {
  it("is undecided without a choice: remember stores nothing and says how to turn it on", async () => {
    const theoAi = aiOf("u_theo", "viewer");
    expect(await getMemorySettings(db(), theo())).toMatchObject({
      aiMemoryEnabled: false,
      choice: "undecided",
      workspaceDefault: "ask",
      workspaceAiMemoryEnabled: true,
    });
    await expect(remember(db(), theoAi, { title: "Likes tea", markdown: "Tea." })).rejects.toMatchObject({
      code: "FORBIDDEN",
      details: { reason: "memoryUndecided" },
      message: expect.stringMatching(/not turned on AI memory/),
    });
    // The person's own notes are never blocked.
    const personal = await ensurePersonalSpace(db(), theo());
    await createPage(db(), theo(), { spaceId: personal.id, title: "My note", markdown: "Fine." });
  });

  it("follows the workspace default while undecided; explicit choices win", async () => {
    await updateWorkspace(db(), mara(), { aiMemoryDefault: "on" });
    expect(await getMemorySettings(db(), theo())).toMatchObject({
      aiMemoryEnabled: true,
      choice: "undecided",
    });
    const stored = await remember(db(), aiOf("u_theo", "viewer"), { title: "Likes tea", markdown: "Tea." });
    expect(stored.outcome).toBe("created");

    await setMemorySettings(db(), theo(), { aiMemoryEnabled: false });
    expect(await getMemorySettings(db(), theo())).toMatchObject({ aiMemoryEnabled: false, choice: "off" });
    await expect(
      remember(db(), aiOf("u_theo", "viewer"), { title: "x", markdown: "x" }),
    ).rejects.toMatchObject({
      details: { reason: "memoryOffPerson" },
    });

    await setMemorySettings(db(), theo(), { aiMemoryEnabled: true });
    await updateWorkspace(db(), mara(), { aiMemoryDefault: "ask" });
    expect(await getMemorySettings(db(), theo())).toMatchObject({ aiMemoryEnabled: true, choice: "on" });

    await updateWorkspace(db(), mara(), { aiMemoryEnabled: false });
    await expect(
      remember(db(), aiOf("u_theo", "viewer"), { title: "x", markdown: "x" }),
    ).rejects.toMatchObject({
      details: { reason: "memoryOffWorkspace" },
    });
    await updateWorkspace(db(), mara(), { aiMemoryEnabled: true });
  });

  it("validates retention choices and keeps settings to the app", async () => {
    await expect(setMemorySettings(db(), theo(), { retentionMonths: 5 })).rejects.toMatchObject({
      code: "INVALID",
    });
    await expect(setMemorySettings(db(), aiOf("u_theo", "viewer"), { notices: false })).rejects.toThrow();
    await expect(updateWorkspace(db(), mara(), { memoryRetentionMaxMonths: 7 })).rejects.toMatchObject({
      code: "INVALID",
    });
    await expect(updateWorkspace(db(), ines(), { memoryRetentionMaxMonths: 12 })).rejects.toThrow();
    const settings = await setMemorySettings(db(), theo(), { retentionMonths: 6 });
    expect(settings).toMatchObject({ retentionMonths: 6, effectiveRetentionMonths: 6, notices: true });
    await setMemorySettings(db(), theo(), { retentionMonths: null });
  });
});

describe("pin, hide, tags and expiry", () => {
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const ai = claude();
    for (const [key, title, tags] of [
      ["visible", "Report format", ["writing", "board"]],
      ["hidden", "Hidden plan Zebra", ["writing"]],
      ["expired", "Old trip Zebra", []],
      ["pinned", "Always answer in German", ["writing"]],
    ] as const) {
      ids[key] = (
        await remember(db(), ai, { title, markdown: `${title}. Details Zebra.`, tags: [...tags] })
      ).page.id;
    }
    await updateMemory(db(), ines(), ids.hidden as string, { hiddenFromAi: true });
    await updateMemory(db(), ines(), ids.pinned as string, { pinned: true });
    await updateMemory(db(), ines(), ids.expired as string, { expiresAt: new Date(Date.now() - 1000) });
    // A note of the person that links to the hidden entry.
    const personal = await ensurePersonalSpace(db(), ines());
    const [hidden] = await db()
      .select({ title: page.title })
      .from(page)
      .where(eq(page.id, ids.hidden as string));
    ids.note = (
      await createPage(db(), ines(), {
        spaceId: personal.id,
        title: "Linking note",
        markdown: `See [[${hidden?.title}]].`,
      })
    ).id;
  });

  it("hides hidden and expired entries from every AI path with the same not found", async () => {
    const ai = claude();
    const visibleIds = (await listMemories(db(), ai, {})).items.map((m) => m.id);
    expect(visibleIds).toContain(ids.visible);
    expect(visibleIds).not.toContain(ids.hidden);
    expect(visibleIds).not.toContain(ids.expired);

    const index = await memoryIndexOf(db(), ai, {});
    expect(index.text).not.toMatch(/Hidden plan|Old trip/);
    expect(index.items.map((m) => m.id)).not.toContain(ids.hidden);

    const missing = await getPage(db(), ai, "no_such_page").catch((e: Error) => e.message);
    for (const id of [ids.hidden, ids.expired] as string[]) {
      expect(await getPage(db(), ai, id).catch((e: Error) => e.message)).toBe(missing);
      await expect(memoryTimeline(db(), ai, { around: id })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(remember(db(), ai, { id, title: "x", markdown: "x" })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      await expect(editPage(db(), ai, id, { mode: "append", markdown: "more" })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      await expect(updatePage(db(), ai, id, { version: 1, title: "x" })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      await expect(forget(db(), ai, id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    // The similar-entries hint and the same-title merge do not see it either.
    expect((await similarMemories(db(), ai, "Hidden plan Zebra")).map((s) => s.id)).not.toContain(ids.hidden);
    const merged = await remember(db(), ai, { title: "Hidden plan Zebra", markdown: "New." });
    expect(merged.outcome).toBe("created");
    expect(merged.page.id).not.toBe(ids.hidden);
    await forget(db(), ai, merged.page.id);
    // Reads are not counted, links do not show it.
    await recordMemoryReads(db(), ai, [ids.hidden as string]);
    expect((await row(ids.hidden as string))?.memoryReadCount).toBe(0);
    const links = await linksOf(db(), ai, ids.note as string);
    expect(links.outgoing.map((l) => l.id)).not.toContain(ids.hidden);
    // Tags of hidden entries are not offered to the AI.
    expect(await countMemoryTags(db(), ai, {})).toEqual(
      expect.not.arrayContaining([expect.objectContaining({ tag: "board", count: 2 })]),
    );
  });

  it("shows the person everything, flagged, and the AI preview leaves the same entries out", async () => {
    const list = await listMemories(db(), ines(), {});
    const byId = new Map(list.items.map((m) => [m.id, m]));
    expect(byId.get(ids.hidden as string)).toMatchObject({ hiddenFromAi: true, expired: false });
    expect(byId.get(ids.expired as string)).toMatchObject({ expired: true });
    expect(byId.get(ids.pinned as string)).toMatchObject({ pinned: true, tags: ["writing"] });
    expect((await listMemories(db(), ines(), { hidden: true })).items.map((m) => m.id)).toEqual([ids.hidden]);
    expect((await listMemories(db(), ines(), { pinned: true })).items.map((m) => m.id)).toEqual([ids.pinned]);
    const preview = await memoryIndexOf(db(), asAiClient(ines()), {});
    expect(preview.items.map((m) => m.id)).not.toContain(ids.hidden);
  });

  it("lists pinned entries first and the tags in use for the AI; tag counts follow the other filters", async () => {
    const index = await memoryIndexOf(db(), claude(), {});
    expect(index.items[0]?.id).toBe(ids.pinned);
    expect(index.text).toMatch(
      /Pinned by the person \(always relevant\):\n- Always answer in German #writing/,
    );
    expect(index.tags).toEqual([
      { tag: "writing", count: 2 },
      { tag: "board", count: 1 },
    ]);
    expect(await countMemoryTags(db(), ines(), { q: "Report" })).toEqual([
      { tag: "board", count: 1 },
      { tag: "writing", count: 1 },
    ]);
    expect((await listMemories(db(), ines(), { tag: "#Board" })).items.map((m) => m.id)).toEqual([
      ids.visible,
    ]);
    expect((await memoryIndexOf(db(), claude(), { tag: "board" })).total).toBe(1);
  });

  it("stores tags from remember, normalised, and keeps them on updates without tags", async () => {
    const ai = claude();
    const saved = await remember(db(), ai, {
      title: "Tagged",
      markdown: "x",
      tags: [" Atlas", "#atlas", "Q1 Plan"],
    });
    expect(saved.page.memoryTags).toEqual(["atlas", "q1-plan"]);
    const updated = await remember(db(), ai, { id: saved.page.id, title: "Tagged", markdown: "y" });
    expect((await row(updated.page.id))?.memoryTags).toEqual(["atlas", "q1-plan"]);
    const merged = await remember(db(), ai, { title: "Tagged", markdown: "z", tags: ["infra"] });
    expect(merged.outcome).toBe("merged");
    expect((await row(saved.page.id))?.memoryTags).toEqual(["atlas", "q1-plan", "infra"]);
    await forget(db(), ai, saved.page.id);
  });

  it("gives a handoff 90 days, lists the latest recent one first, and lets the AI set expiry", async () => {
    const ai = claude();
    const handoff = await remember(db(), ai, {
      title: "Handoff: pricing",
      markdown: "Done: memo. Next: board.",
      kind: "handoff",
    });
    const expires = handoff.page.expiresAt?.getTime() ?? 0;
    expect(Math.round((expires - Date.now()) / DAY)).toBe(90);
    const index = await memoryIndexOf(db(), ai, {});
    expect(index.handoff?.id).toBe(handoff.page.id);
    expect(index.text.split("\n").slice(1, 4).join("\n")).toMatch(
      /Latest handoff \(continue from here\):\n- \[handoff\] Handoff: pricing \(id: .*expires \d{4}-\d{2}-\d{2}\)/,
    );
    // Filtered indexes and old handoffs do not get the top slot.
    expect((await memoryIndexOf(db(), ai, { kind: "fact" })).handoff).toBeNull();
    await db()
      .update(page)
      .set({ updatedAt: new Date(Date.now() - 15 * DAY) })
      .where(eq(page.id, handoff.page.id));
    expect((await memoryIndexOf(db(), ai, {})).handoff).toBeNull();

    const shortLived = await remember(db(), ai, {
      title: "Trip",
      markdown: "Lund next week.",
      expiresInDays: 7,
    });
    expect(Math.round(((shortLived.page.expiresAt?.getTime() ?? 0) - Date.now()) / DAY)).toBe(7);
    const cleared = await remember(db(), ai, {
      id: shortLived.page.id,
      title: "Trip",
      markdown: "Lund.",
      expiresInDays: null,
    });
    expect(cleared.page.expiresAt).toBeNull();
    await expect(remember(db(), ai, { title: "x", markdown: "x", expiresInDays: 0 })).rejects.toMatchObject({
      code: "INVALID",
    });
    for (const id of [handoff.page.id, shortLived.page.id]) await forget(db(), ai, id);
  });

  it("sets pins, hiding and tags only from the app, and only on one's own entries", async () => {
    await expect(updateMemory(db(), claude(), ids.visible as string, { pinned: true })).rejects.toThrow(
      /browser/,
    );
    for (const other of [mara(), jonas(), theo()]) {
      await expect(
        updateMemory(db(), other, ids.visible as string, { hiddenFromAi: true }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    }
    const before = await row(ids.visible as string);
    const flags = await updateMemory(db(), ines(), ids.visible as string, { tags: ["Board", "board", "Q1"] });
    expect(flags).toMatchObject({ tags: ["board", "q1"], pinned: false, hiddenFromAi: false });
    const after = await row(ids.visible as string);
    expect(after?.updatedAt).toEqual(before?.updatedAt);
    expect(after?.version).toBe(before?.version);
  });
});

describe("provenance of AI writes", () => {
  it("keeps the AI client and time through later edits by the person", async () => {
    const saved = await remember(db(), claude(), { title: "Provenance", markdown: "Written by AI." });
    expect(await row(saved.page.id)).toMatchObject({ createdVia: "Claude", aiEditedVia: "Claude" });
    const aiAt = (await row(saved.page.id))?.aiEditedAt;
    expect(aiAt).toBeInstanceOf(Date);
    await editPage(db(), ines(), saved.page.id, { mode: "replace", markdown: "Edited by Ines." });
    expect(await row(saved.page.id)).toMatchObject({
      updatedVia: null,
      aiEditedVia: "Claude",
      aiEditedAt: aiAt,
    });
    await forget(db(), claude(), saved.page.id);
  });
});

describe("Inbox notices for AI memory writes", () => {
  beforeEach(async () => {
    await db().delete(inboxNotice);
  });

  it("keeps one notice per client and day with counts, never content", async () => {
    const ai = claude();
    const a = await remember(db(), ai, { title: "Notice one", markdown: "secret project Falcon" });
    await remember(db(), ai, { title: "Notice two", markdown: "x" });
    await remember(db(), ai, { title: "Notice three", markdown: "x" });
    await remember(db(), ai, { id: a.page.id, title: "Notice one", markdown: "y" });
    await remember(db(), aiOf("u_ines", "editor", "Langdock"), { title: "Notice four", markdown: "x" });
    await forget(db(), ai, a.page.id);

    const { items } = await listNotices(db(), ines());
    expect(items.map((n) => [n.title, n.count])).toEqual([
      ["Claude remembered 3 things, updated 1 and forgot 1", 5],
      ["Langdock remembered 1 thing", 1],
    ]);
    expect(JSON.stringify(items)).not.toMatch(/Falcon|Notice one/);
    expect(items[0]?.link).toMatch(/^\/memory\?via=Claude&since=\d{4}-\d{2}-\d{2}$/);
    expect(await countUnreadNotices(db(), ines())).toBe(2);
  });

  it("starts a new notice the next day and marks an updated one unread again", async () => {
    const ai = claude();
    const day1 = new Date("2026-12-07T10:00:00Z");
    await noteMemoryActivity(db(), ai, "created", day1);
    const [first] = (await listNotices(db(), ines())).items;
    await markNoticesRead(db(), ines(), first?.id);
    expect(await countUnreadNotices(db(), ines())).toBe(0);
    await noteMemoryActivity(db(), ai, "created", new Date("2026-12-07T18:00:00Z"));
    expect(await countUnreadNotices(db(), ines())).toBe(1);
    await noteMemoryActivity(db(), ai, "created", new Date("2026-12-08T09:00:00Z"));
    const { items } = await listNotices(db(), ines());
    expect(items.map((n) => [n.data.day, n.count])).toEqual([
      ["2026-12-08", 1],
      ["2026-12-07", 2],
    ]);
  });

  it("is not sent for the person's own writes, imports, or when turned off", async () => {
    const personal = await ensurePersonalSpace(db(), ines());
    const own = await createPage(db(), ines(), {
      spaceId: personal.id,
      title: "Typed by Ines",
      markdown: "x",
      isMemory: true,
    });
    await commitMemoryImport(db(), ines(), { entries: [{ content: "Imported fact." }] });
    expect((await listNotices(db(), ines())).items).toEqual([]);

    await setMemorySettings(db(), ines(), { notices: false });
    await remember(db(), claude(), { title: "Quiet", markdown: "x" });
    expect((await listNotices(db(), ines())).items).toEqual([]);
    await setMemorySettings(db(), ines(), { notices: true });
    await trashPage(db(), ines(), own.id);
  });

  it("belongs to the person only, also for owners and admins", async () => {
    await remember(db(), claude(), { title: "Mine", markdown: "x" });
    const [notice] = (await listNotices(db(), ines())).items;
    for (const other of [mara(), jonas()]) {
      expect((await listNotices(db(), other)).items).toEqual([]);
      await expect(markNoticesRead(db(), other, notice?.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(await markNoticesRead(db(), other)).toEqual({ updated: 0 });
      await expect(dismissNotice(db(), other, notice?.id as string)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    }
    await expect(listNotices(db(), claude())).rejects.toThrow(/browser/);
    await dismissNotice(db(), ines(), notice?.id as string);
    expect((await listNotices(db(), ines())).items).toEqual([]);
  });
});

describe("change signal", () => {
  it("changes on every create, flag change, read, trash and delete, and only for the owner", async () => {
    const v0 = await memoryVersion(db(), ines());
    const maraBefore = await memoryVersion(db(), mara());
    const saved = await remember(db(), claude(), { title: "Signal", markdown: "x" });
    const v1 = await memoryVersion(db(), ines());
    expect(v1.version).not.toBe(v0.version);
    expect(v1).toMatchObject({ count: v0.count + 1, latestId: saved.page.id });

    await updateMemory(db(), ines(), saved.page.id, { pinned: true });
    const v2 = await memoryVersion(db(), ines());
    expect(v2.version).not.toBe(v1.version);
    await recordMemoryReads(db(), claude(), [saved.page.id]);
    const v3 = await memoryVersion(db(), ines());
    expect(v3.version).not.toBe(v2.version);
    await forget(db(), claude(), saved.page.id);
    const v4 = await memoryVersion(db(), ines());
    expect(v4).toMatchObject({ count: v0.count, trashed: v0.trashed + 1 });
    await deletePage(db(), ines(), saved.page.id);
    const v5 = await memoryVersion(db(), ines());
    expect(v5.version).not.toBe(v4.version);
    expect(v5.trashed).toBe(v0.trashed);

    expect(await memoryVersion(db(), mara())).toEqual(maraBefore);
    await expect(memoryVersion(db(), claude())).rejects.toThrow(/browser/);
  });
});

describe("import", () => {
  it("previews candidates with duplicates and secrets marked, writing nothing", async () => {
    await remember(db(), claude(), { title: "Prefers concise answers", markdown: "Short, decision first." });
    const before = await memoryVersion(db(), ines());
    const preview = await previewMemoryImport(db(), ines(), {
      text: [
        "Prefers concise answers.",
        "Uses IBAN DE89 3704 0044 0532 0130 00 for refunds.",
        "Short, decision first.",
        "Lives in Leipzig.",
        "Lives in Leipzig.",
        `sk-proj-${"aB3dE5fG7hJ9kL2mN4pQ".repeat(2)}`,
      ].join("\n"),
    });
    expect(preview.format).toBe("lines");
    expect(preview.candidates.map((c) => [c.title, c.duplicate?.match ?? null, c.duplicateOfIndex])).toEqual([
      ["Prefers concise answers", "title", null],
      ["Uses IBAN [redacted] for refunds", null, null],
      ["Short, decision first", "content", null],
      ["Lives in Leipzig", null, null],
      ["Lives in Leipzig", null, 3],
      ["", null, null],
    ]);
    expect(preview.candidates[1]).toMatchObject({ redacted: 1, empty: false });
    expect(preview.candidates[5]).toMatchObject({ empty: true, redacted: 1 });
    expect((await memoryVersion(db(), ines())).version).toBe(before.version);
  });

  it("stores the chosen entries as Import, with kind and tags, redacted, in one request", async () => {
    const result = await commitMemoryImport(db(), ines(), {
      entries: [
        { title: "Trip planning", content: "Plans trips by train.", kind: "preference", tags: ["Travel"] },
        { content: "Card 4111 1111 1111 1111 is the company card." },
        { content: "   " },
      ],
    });
    expect(result.created).toHaveLength(2);
    expect(result.skipped).toEqual([{ index: 2, reason: "empty" }]);
    expect(result.redacted).toBe(1);
    const first = await row(result.created[0]?.id as string);
    expect(first).toMatchObject({
      createdVia: "Import",
      isMemory: true,
      memoryKind: "preference",
      memoryTags: ["travel"],
      aiEditedVia: null,
    });
    const second = await row(result.created[1]?.id as string);
    expect(second?.contentMarkdown).not.toMatch(/4111/);
    expect(second?.title).toBe("Card [redacted] is the company card");
    const [audit] = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "memory.import"))
      .orderBy(desc(auditLog.createdAt))
      .limit(1);
    expect(audit?.metadata).toEqual({ created: 2, skipped: 1, redacted: 1 });
    expect(audit?.targetId).toBeNull();
  });

  it("is limited and only for the person in the app", async () => {
    const many = Array.from({ length: MAX_IMPORT_ENTRIES + 1 }, (_, i) => ({ content: `Fact ${i}` }));
    await expect(commitMemoryImport(db(), ines(), { entries: many })).rejects.toMatchObject({
      code: "INVALID",
    });
    await expect(commitMemoryImport(db(), ines(), { entries: [] })).rejects.toMatchObject({
      code: "INVALID",
    });
    await expect(previewMemoryImport(db(), claude(), { text: "x" })).rejects.toThrow(/browser/);
    await expect(commitMemoryImport(db(), claude(), { entries: [{ content: "x" }] })).rejects.toThrow(
      /browser/,
    );
    // Duplicates are only looked for in the caller's own memory.
    const theirs = await previewMemoryImport(db(), mara(), { text: "Prefers concise answers." });
    expect(theirs.candidates[0]?.duplicate).toBeNull();
  });
});

describe("export", () => {
  it("exports every entry with all fields, the trash marked, as JSON and Markdown", async () => {
    const ai = claude();
    const linked = await remember(db(), ai, { title: "Export target", markdown: "Target." });
    const entry = await remember(db(), ai, {
      title: "Export me",
      markdown: "See [[Export target]].",
      kind: "fact",
      tags: ["export"],
    });
    await remember(db(), ai, {
      id: entry.page.id,
      title: "Export me",
      markdown: "See [[Export target]]. v2",
    });
    await recordMemoryReads(db(), ai, [entry.page.id]);
    const trashed = await remember(db(), ai, { title: "Export trashed", markdown: "Gone." });
    await forget(db(), ai, trashed.page.id);

    const json = await exportMemory(db(), ines(), { format: "json" });
    expect(json).toMatchObject({ mimeType: "application/json", part: 1, parts: 1 });
    expect(json.filename).toMatch(/^octavo-ai-memory-\d{4}-\d{2}-\d{2}\.json$/);
    const doc = JSON.parse(json.content) as MemoryExportDocument;
    expect(doc).toMatchObject({
      schema: "octavo.memory-export",
      schemaVersion: 1,
      person: { id: "u_ines", name: "Ines" },
      workspace: { id: ORG, name: "Fernhill" },
    });
    const exported = doc.entries.find((e) => e.id === entry.page.id);
    expect(exported).toMatchObject({
      title: "Export me",
      kind: "fact",
      tags: ["export"],
      inTrash: false,
      createdVia: "Claude",
      updatedVia: "Claude",
      aiEditedVia: "Claude",
      readCount: 1,
      links: [{ id: linked.page.id, title: "Export target" }],
    });
    expect(exported?.content).toContain("v2");
    expect(exported?.versions.length).toBeGreaterThanOrEqual(1);
    expect(doc.entries.find((e) => e.id === trashed.page.id)).toMatchObject({ inTrash: true });
    expect(doc.entries.every((e) => e.id && typeof e.content === "string")).toBe(true);

    const md = await exportMemory(db(), ines(), { format: "markdown" });
    expect(md.mimeType).toBe("text/markdown");
    expect(md.content).toMatch(/^# AI memory export/);
    expect(md.content).toContain("## Export me");
    expect(md.content).toMatch(/In the trash since \d{4}-\d{2}-\d{2}/);
  });

  it("contains only the caller's own memory and is only for the person in the app", async () => {
    for (const other of [mara(), jonas()]) {
      const doc = JSON.parse((await exportMemory(db(), other)).content) as MemoryExportDocument;
      expect(JSON.stringify(doc)).not.toMatch(/Export me|u_ines/);
    }
    await expect(exportMemory(db(), claude())).rejects.toThrow(/browser/);
  });
});

describe("access log", () => {
  it("lists the person's own AI activity on memory and private notes, without query text, paged", async () => {
    await db().delete(auditLog);
    const ai = claude();
    await appendAudit(db(), ai, {
      action: "ai.recall",
      metadata: { withQuery: false, resultCount: 4, private: true, client: "Claude", outcome: "ok" },
    });
    await tick();
    await appendAudit(db(), ai, {
      action: "ai.recall",
      metadata: { withQuery: true, resultCount: 2, private: true, client: "Claude", outcome: "ok" },
    });
    await tick();
    await appendAudit(db(), ai, {
      action: "ai.fetch",
      metadata: { private: true, privateCount: 3, client: "Claude", outcome: "ok" },
    });
    await tick();
    await appendAudit(db(), ai, {
      action: "ai.search",
      metadata: { resultCount: 5, client: "Claude", outcome: "ok" },
    });
    await tick();
    await appendAudit(db(), ai, {
      action: "ai.remember",
      metadata: { update: true, client: "Claude", outcome: "ok" },
    });
    await tick();
    await appendAudit(db(), ai, {
      action: "ai.remember",
      metadata: { update: false, client: "Claude", outcome: "memory_off_person" },
    });
    await tick();
    await appendAudit(db(), aiOf("u_mara", "owner"), {
      action: "ai.recall",
      metadata: { private: true, outcome: "ok" },
    });
    await tick();
    await commitMemoryImport(db(), ines(), { entries: [{ content: "Logged import." }] });

    const page1 = await memoryAccessLog(db(), ines(), { limit: 4 });
    expect(page1.items.map((i) => [i.action, i.client, i.count, i.outcome])).toEqual([
      ["import", null, 1, "ok"],
      ["remember", "Claude", 1, "memory_off_person"],
      ["update", "Claude", 1, "ok"],
      ["fetch", "Claude", 3, "ok"],
    ]);
    expect(page1.nextCursor).toBeTruthy();
    const page2 = await memoryAccessLog(db(), ines(), { limit: 4, cursor: page1.nextCursor as string });
    expect(page2.items.map((i) => i.action)).toEqual(["recall_search", "recall_index"]);
    expect(page2.nextCursor).toBeNull();
    expect(JSON.stringify(page1)).not.toMatch(/query/i);

    // Owners and admins see only their own.
    expect((await memoryAccessLog(db(), mara())).items.map((i) => i.action)).toEqual(["recall_index"]);
    expect((await memoryAccessLog(db(), jonas())).items).toEqual([]);
    await expect(memoryAccessLog(db(), claude())).rejects.toThrow(/browser/);
  });
});

describe("retention", () => {
  const make = async (title: string) =>
    (await remember(db(), claude(), { title, markdown: `${title}.` })).page.id;

  it("hides entries past the personal period from AI at once; pinned ones only by the workspace cap", async () => {
    const old = await make("Retention old");
    const fresh = await make("Retention fresh");
    const pinned = await make("Retention pinned");
    const read = await make("Retention read");
    await updateMemory(db(), ines(), pinned, { pinned: true });
    for (const id of [old, pinned, read]) await age(id, 100);
    await db()
      .update(page)
      .set({ memoryReadAt: new Date(Date.now() - 10 * DAY) })
      .where(eq(page.id, read));

    const aiSees = async () =>
      (await listMemories(db(), claude(), { q: "Retention" })).items.map((m) => m.title);
    expect(await aiSees()).toHaveLength(4);
    await setMember("u_ines", { memoryRetentionMonths: 3 });
    expect((await aiSees()).sort()).toEqual(["Retention fresh", "Retention pinned", "Retention read"]);
    const own = await listMemories(db(), ines(), { q: "Retention" });
    expect(own.items.find((m) => m.id === old)).toMatchObject({ expired: true });

    await setWorkspace({ memoryRetentionMaxMonths: 3 });
    expect((await aiSees()).sort()).toEqual(["Retention fresh", "Retention read"]);
    expect(await getMemorySettings(db(), ines())).toMatchObject({
      retentionMonths: 3,
      workspaceRetentionMaxMonths: 3,
      effectiveRetentionMonths: 3,
    });

    // Also trashes the entry that expired in an earlier test.
    expect((await runMemoryRetention(db())).trashed).toBeGreaterThanOrEqual(2);
    expect((await row(old))?.deletedAt).toBeInstanceOf(Date);
    expect((await row(pinned))?.deletedAt).toBeInstanceOf(Date);
    expect((await row(fresh))?.deletedAt).toBeNull();
    expect((await row(read))?.deletedAt).toBeNull();

    await setWorkspace({ memoryRetentionMaxMonths: null });
    await setMember("u_ines", { memoryRetentionMonths: null });
    for (const id of [fresh, read]) await forget(db(), claude(), id);
  });

  it("trashes entries past their expiry, and restoring one clears the expiry", async () => {
    const id = await make("Retention expiring");
    await updateMemory(db(), ines(), id, { expiresAt: new Date(Date.now() - DAY) });
    expect((await runMemoryRetention(db())).trashed).toBe(1);
    await restorePage(db(), ines(), id);
    expect(await row(id)).toMatchObject({ deletedAt: null, expiresAt: null });
    expect((await listMemories(db(), claude(), {})).items.map((m) => m.id)).toContain(id);
    await forget(db(), claude(), id);
  });

  it("deletes memory entries 30 days after they went to the trash, with everything derived", async () => {
    const id = await make("Retention purge");
    await forget(db(), claude(), id);
    await db()
      .update(page)
      .set({ deletedAt: new Date(Date.now() - 29 * DAY) })
      .where(eq(page.id, id));
    expect((await runMemoryRetention(db())).purged).toBe(0);
    await db()
      .update(page)
      .set({ deletedAt: new Date(Date.now() - 31 * DAY) })
      .where(eq(page.id, id));
    expect((await runMemoryRetention(db())).purged).toBeGreaterThanOrEqual(1);
    expect(await row(id)).toBeUndefined();
    expect(await db().select().from(pageVersion).where(eq(pageVersion.pageId, id))).toEqual([]);
  });
});

describe("erasing memory", () => {
  const derivedRows = async (ids: string[]) => ({
    pages: (await db().select({ id: page.id }).from(page).where(inArray(page.id, ids))).length,
    versions: (await db().select().from(pageVersion).where(inArray(pageVersion.pageId, ids))).length,
    links: (
      await db()
        .select()
        .from(pageLink)
        .where(inArray(pageLink.sourcePageId, ids))
        .union(db().select().from(pageLink).where(inArray(pageLink.targetPageId, ids)))
    ).length,
    chunks: (await db().select().from(pageChunk).where(inArray(pageChunk.pageId, ids))).length,
    searchJobs: (await db().select().from(searchJob).where(inArray(searchJob.pageId, ids))).length,
    comments: (await db().select().from(comment).where(inArray(comment.pageId, ids))).length,
    files: (await db().select().from(file).where(inArray(file.pageId, ids))).length,
    favorites: (await db().select().from(favorite).where(inArray(favorite.pageId, ids))).length,
    recents: (await db().select().from(recentPage).where(inArray(recentPage.pageId, ids))).length,
  });
  const NONE = {
    pages: 0,
    versions: 0,
    links: 0,
    chunks: 0,
    searchJobs: 0,
    comments: 0,
    files: 0,
    favorites: 0,
    recents: 0,
  };

  /** A memory entry with versions, links both ways, a comment, a file, a favourite and a recent view. */
  async function richEntry(title: string) {
    const ai = claude();
    const target = await remember(db(), ai, { title: `${title} target`, markdown: "Target." });
    const entry = await remember(db(), ai, { title, markdown: `See [[${title} target]].` });
    await remember(db(), ai, { id: entry.page.id, title, markdown: `See [[${title} target]]. Updated.` });
    await remember(db(), ai, {
      id: target.page.id,
      title: `${title} target`,
      markdown: `Back to [[${title}]].`,
    });
    await createComment(db(), ines(), { pageId: entry.page.id, body: "My comment" });
    await uploadFile(
      db(),
      storage,
      ines(),
      { name: "notes.pdf", bytes: new TextEncoder().encode("%PDF-1.4 %%EOF"), pageId: entry.page.id },
      { maxBytes: 1_000_000 },
    );
    await setFavorite(db(), ines(), entry.page.id, true);
    await recordView(db(), ines(), entry.page.id);
    return [entry.page.id, target.page.id];
  }

  it("forget plus deleting from the trash removes every derived row and queues the file bytes", async () => {
    const ids = await richEntry("Single erase");
    const before = await derivedRows(ids);
    expect(before).toMatchObject({ pages: 2, comments: 1, files: 1, favorites: 1, recents: 1 });
    expect(before.versions).toBeGreaterThan(0);
    expect(before.links).toBeGreaterThan(0);
    await db().delete(job).where(eq(job.kind, DELETE_BLOBS_JOB));
    for (const id of ids) {
      await forget(db(), claude(), id);
      await deletePage(db(), ines(), id);
    }
    expect(await derivedRows(ids)).toEqual(NONE);
    expect(await db().select().from(job).where(eq(job.kind, DELETE_BLOBS_JOB))).toHaveLength(1);
  });

  it("erase all needs the confirmation, works only for the person, and leaves other memory alone", async () => {
    await expect(eraseAllMemory(db(), ines(), { confirm: "yes" })).rejects.toMatchObject({ code: "INVALID" });
    await expect(eraseAllMemory(db(), claude(), { confirm: ERASE_ALL_CONFIRMATION })).rejects.toThrow(
      /browser/,
    );
  });

  it("erases every memory entry of the caller, also in the trash, with everything derived", async () => {
    const maraEntry = await remember(db(), aiOf("u_mara", "owner"), {
      title: "Mara keeps this",
      markdown: "x",
    });
    const ids = await richEntry("Erase all");
    const trashed = await remember(db(), claude(), { title: "Erase trashed", markdown: "x" });
    await forget(db(), claude(), trashed.page.id);
    // A note the person nested below an entry stays.
    const personal = await ensurePersonalSpace(db(), ines());
    const child = await createPage(db(), ines(), {
      spaceId: personal.id,
      parentId: ids[0] as string,
      title: "Child note",
      markdown: "Mine.",
    });
    await remember(db(), claude(), { title: "Notice maker", markdown: "x" });
    expect((await listNotices(db(), ines())).items.length).toBeGreaterThan(0);

    const all = (
      await db()
        .select({ id: page.id })
        .from(page)
        .where(and(eq(page.spaceId, personal.id), eq(page.isMemory, true)))
    ).map((r) => r.id);
    expect(all).toContain(trashed.page.id);

    await db().delete(auditLog);
    const result = await eraseAllMemory(db(), ines(), { confirm: ERASE_ALL_CONFIRMATION });
    expect(result).toEqual({ deleted: all.length, keptNotes: 1 });
    expect(await derivedRows(all)).toEqual(NONE);
    expect((await listMemories(db(), ines(), {})).total).toBe(0);
    expect(await db().select().from(inboxNotice).where(eq(inboxNotice.userId, "u_ines"))).toEqual([]);
    expect(await row(child.id)).toMatchObject({ parentId: null, deletedAt: null });
    expect(await row(maraEntry.page.id)).toBeDefined();

    const audit = await db().select().from(auditLog);
    expect(audit.map((a) => [a.action, a.metadata, a.targetId])).toEqual([
      ["memory.erase_all", { entries: all.length }, null],
    ]);
  });
});

/** The database, running `sideEffect` once right before the next transaction starts: a race, made exact. */
function raceBeforeTransaction(sideEffect: () => Promise<unknown>): typeof handle.db {
  let pending = true;
  const real = db();
  return new Proxy(real, {
    get(target, prop) {
      if (prop === "transaction" && pending) {
        return async (...args: Parameters<typeof real.transaction>) => {
          pending = false;
          await sideEffect();
          return target.transaction(...args);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

describe("memory off means off for AI clients", () => {
  it("hides every memory entry on every path while memory is off; other notes stay; the person sees all", async () => {
    const maraAi = () => aiOf("u_mara", "owner");
    const entry = (await remember(db(), maraAi(), { title: "Narwhal habits", markdown: "Narwhal facts." }))
      .page;
    const personal = await ensurePersonalSpace(db(), mara());
    const note = await createPage(db(), mara(), {
      spaceId: personal.id,
      title: "Narwhal note",
      markdown: "Narwhal note.",
    });
    const sees = async () => {
      const ai = maraAi();
      const has = (ids: string[]) => ids.includes(entry.id);
      return {
        list: has((await listMemories(db(), ai, {})).items.map((m) => m.id)),
        index: has((await memoryIndexOf(db(), ai, {})).items.map((m) => m.id)),
        fetch: await getPage(db(), ai, entry.id).then(
          () => true,
          () => false,
        ),
        tree: has((await pageTree(db(), ai, personal.id)).map((p) => p.id)),
        changes: has((await changedSince(db(), ai, new Date(0), 100, "memory")).map((p) => p.id)),
        search: has(
          (await searchWithMode(db(), ai, { query: "Narwhal", scope: "private" })).hits.map((h) => h.page.id),
        ),
        note: await getPage(db(), ai, note.id).then(
          () => true,
          () => false,
        ),
      };
    };
    const ALL = { list: true, index: true, fetch: true, tree: true, changes: true, search: true, note: true };
    expect(await sees()).toEqual(ALL);

    const offStates: Array<[string, () => Promise<unknown>]> = [
      ["the person turned it off", () => setMember("u_mara", { aiMemoryEnabled: false })],
      ["undecided with the default ask", () => setMember("u_mara", { aiMemoryEnabled: null })],
      ["the workspace switch is off", () => setWorkspace({ aiMemoryEnabled: false })],
    ];
    for (const [, turnOff] of offStates) {
      await turnOff();
      expect(await sees()).toEqual({
        ...ALL,
        list: false,
        index: false,
        fetch: false,
        tree: false,
        changes: false,
        search: false,
      });
      const index = await memoryIndexOf(db(), maraAi(), {});
      expect(index).toMatchObject({ memoryEnabled: false, total: 0 });
      expect(index.offReason).not.toBeNull();
      await expect(memoryTimeline(db(), maraAi(), { around: entry.id })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      await recordMemoryReads(db(), maraAi(), [entry.id]);
      expect((await row(entry.id))?.memoryReadCount).toBe(0);
      // The person in the app sees everything.
      expect((await listMemories(db(), mara(), {})).items.map((m) => m.id)).toContain(entry.id);
      await setWorkspace({ aiMemoryEnabled: true });
      await setMember("u_mara", { aiMemoryEnabled: true });
    }

    // Undecided while the workspace default is on: memory is on.
    await setMember("u_mara", { aiMemoryEnabled: null });
    await updateWorkspace(db(), mara(), { aiMemoryDefault: "on" });
    expect((await sees()).list).toBe(true);
    await updateWorkspace(db(), mara(), { aiMemoryDefault: "ask" });
    await setMember("u_mara", { aiMemoryEnabled: true });
    await trashPage(db(), mara(), note.id);
    await forget(db(), maraAi(), entry.id);
  });
});

describe("subtrees, breadcrumbs and AI clients", () => {
  it("never moves, trashes or deletes a page with hidden memory below it for an AI client", async () => {
    const personal = await ensurePersonalSpace(db(), ines());
    const parent = await createPage(db(), claude(), {
      spaceId: personal.id,
      title: "Subtree parent",
      markdown: "x",
    });
    const child = (await remember(db(), claude(), { title: "Subtree child", markdown: "x" })).page;
    await movePage(db(), ines(), child.id, { parentId: parent.id });
    await updateMemory(db(), ines(), child.id, { hiddenFromAi: true });

    const locked = /Some subpages of this page are restricted/;
    await expect(movePage(db(), claude(), parent.id, { parentId: null })).rejects.toThrow(locked);
    await expect(trashPage(db(), claude(), parent.id)).rejects.toThrow(locked);
    await trashPage(db(), ines(), parent.id);
    await expect(deletePage(db(), claude(), parent.id)).rejects.toThrow(locked);
    await restorePage(db(), ines(), parent.id);
    expect(await row(child.id)).toMatchObject({ isMemory: true, hiddenFromAi: true, deletedAt: null });

    // Expired entries count the same; without anything hidden below, the AI client may.
    await updateMemory(db(), ines(), child.id, {
      hiddenFromAi: false,
      expiresAt: new Date(Date.now() - DAY),
    });
    await expect(trashPage(db(), claude(), parent.id)).rejects.toThrow(locked);
    await updateMemory(db(), ines(), child.id, { expiresAt: null });
    expect((await trashPage(db(), claude(), parent.id)).count).toBe(2);
    await deletePage(db(), ines(), parent.id);
  });

  it("blanks hidden, expired and trashed parents in an AI client's breadcrumb", async () => {
    const personal = await ensurePersonalSpace(db(), ines());
    const parents = {
      hidden: (await remember(db(), claude(), { title: "Crumb Walrus hidden", markdown: "x" })).page.id,
      expired: (await remember(db(), claude(), { title: "Crumb Walrus expired", markdown: "x" })).page.id,
      trashed: (await remember(db(), claude(), { title: "Crumb Walrus trashed", markdown: "x" })).page.id,
    };
    const children: Record<string, string> = {};
    for (const [key, parentId] of Object.entries(parents)) {
      children[key] = (
        await createPage(db(), ines(), {
          spaceId: personal.id,
          parentId,
          title: `Crumb child ${key}`,
          markdown: "x",
        })
      ).id;
    }
    await updateMemory(db(), ines(), parents.hidden, { hiddenFromAi: true });
    await updateMemory(db(), ines(), parents.expired, { expiresAt: new Date(Date.now() - DAY) });
    await db().update(page).set({ deletedAt: new Date() }).where(eq(page.id, parents.trashed));

    for (const [key, parentId] of Object.entries(parents)) {
      const crumbs = (await getPage(db(), claude(), children[key] as string)).breadcrumb;
      expect(crumbs).toEqual([{ id: parentId, title: "", hidden: true }]);
    }
    const own = (await getPage(db(), ines(), children.hidden as string)).breadcrumb;
    expect(own).toEqual([{ id: parents.hidden, title: "Crumb Walrus hidden", hidden: false }]);
    for (const id of [...Object.values(children), ...Object.values(parents)]) {
      await db().delete(page).where(eq(page.id, id));
    }
  });
});

describe("retention, round 2", () => {
  const make = async (title: string) =>
    (await remember(db(), claude(), { title, markdown: `${title}.` })).page.id;

  it("keeps everything nested below a trashed or deleted entry, memory too, and audits counts", async () => {
    const personal = await ensurePersonalSpace(db(), ines());
    const parent = await make("Nest parent");
    const childMemory = await make("Nest child memory");
    await movePage(db(), ines(), childMemory, { parentId: parent });
    const childNote = (
      await createPage(db(), ines(), {
        spaceId: personal.id,
        parentId: parent,
        title: "Nest note",
        markdown: "x",
      })
    ).id;
    await age(parent, 100);
    const childUpdated = (await row(childMemory))?.updatedAt;
    await setMember("u_ines", { memoryRetentionMonths: 3 });
    await db().delete(auditLog);
    try {
      expect((await runMemoryRetention(db())).trashed).toBe(1);
      expect(await row(parent)).toMatchObject({ deletedAt: expect.any(Date) });
      expect(await row(childMemory)).toMatchObject({
        parentId: null,
        deletedAt: null,
        updatedAt: childUpdated,
      });
      expect(await row(childNote)).toMatchObject({ parentId: null, deletedAt: null });
      const [audit] = await db().select().from(auditLog).where(eq(auditLog.action, "memory.retention"));
      expect(audit).toMatchObject({
        actorType: "system",
        organizationId: ORG,
        targetId: null,
        metadata: { trashed: 1, purged: 0, people: 1 },
      });

      // Deleting it for good keeps the children too (they were nested again meanwhile).
      await db()
        .update(page)
        .set({ parentId: parent })
        .where(inArray(page.id, [childMemory, childNote]));
      await db()
        .update(page)
        .set({ deletedAt: new Date(Date.now() - 31 * DAY) })
        .where(eq(page.id, parent));
      expect((await runMemoryRetention(db())).purged).toBe(1);
      expect(await row(parent)).toBeUndefined();
      expect(await row(childMemory)).toMatchObject({ parentId: null, deletedAt: null });
      expect(await row(childNote)).toMatchObject({ parentId: null, deletedAt: null });
    } finally {
      await setMember("u_ines", { memoryRetentionMonths: null });
    }
    await forget(db(), claude(), childMemory);
    await trashPage(db(), ines(), childNote);
  });

  it("checks again while trashing and deleting: an entry used or restored meanwhile stays", async () => {
    const used = await make("Race used");
    await age(used, 400);
    await setWorkspace({ memoryRetentionMaxMonths: 12 });
    try {
      const touched = raceBeforeTransaction(() =>
        db().update(page).set({ updatedAt: new Date() }).where(eq(page.id, used)),
      );
      expect((await runMemoryRetention(touched)).trashed).toBe(0);
      expect((await row(used))?.deletedAt).toBeNull();
    } finally {
      await setWorkspace({ memoryRetentionMaxMonths: null });
    }

    const restored = await make("Race restored");
    await forget(db(), claude(), restored);
    await db()
      .update(page)
      .set({ deletedAt: new Date(Date.now() - 31 * DAY) })
      .where(eq(page.id, restored));
    const restoring = raceBeforeTransaction(() =>
      db().update(page).set({ deletedAt: null }).where(eq(page.id, restored)),
    );
    expect((await runMemoryRetention(restoring)).purged).toBe(0);
    expect(await row(restored)).toMatchObject({ deletedAt: null });
    for (const id of [used, restored]) await forget(db(), claude(), id);
  });

  it("queues the next day's run also when a run fails", async () => {
    await db().delete(job).where(eq(job.kind, MEMORY_RETENTION_JOB));
    await expect(
      memoryRetentionJob(db(), async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    const queued = await db().select().from(job).where(eq(job.kind, MEMORY_RETENTION_JOB));
    expect(queued).toHaveLength(1);
    expect(queued[0]?.runAt.getTime()).toBeGreaterThan(Date.now());
    expect(queued[0]?.dedupeKey).toMatch(/^memory\.retention:\d{4}-\d{2}-\d{2}$/);
  });

  it("queues today's run on the first memory listing of the day, once", async () => {
    await db().delete(job).where(eq(job.kind, MEMORY_RETENTION_JOB));
    resetMemoryUse();
    await listMemories(db(), ines(), {});
    await memoryIndexOf(db(), claude(), {});
    const queued = await db().select().from(job).where(eq(job.kind, MEMORY_RETENTION_JOB));
    expect(queued).toHaveLength(1);
    expect(queued[0]?.runAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(queued[0]?.dedupeKey).toBe(`${MEMORY_RETENTION_JOB}:${new Date().toISOString().slice(0, 10)}`);
    await db().delete(job).where(eq(job.kind, MEMORY_RETENTION_JOB));
  });

  it("tells each affected person once when an admin lowers the cap, with counts and the date", async () => {
    const old = await make("Cap lowered entry");
    await age(old, 250);
    await db().delete(inboxNotice);
    await updateWorkspace(db(), mara(), { memoryRetentionMaxMonths: 6 });
    try {
      const { items } = await listNotices(db(), ines());
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        kind: "memory.retention_cap",
        count: 1,
        data: { entries: 1, months: 6 },
      });
      expect(items[0]?.title).toMatch(
        /^1 memory entry will be deleted on \d{4}-\d{2}-\d{2} under the workspace limit\. Until then you can restore it from the trash\.$/,
      );
      expect((await listNotices(db(), mara())).items).toEqual([]);
      // Trashed by the next run, restorable from the trash: restoring keeps it (trashing counts as a change).
      await runMemoryRetention(db());
      await restorePage(db(), ines(), old);
      expect((await runMemoryRetention(db())).trashed).toBe(0);
      expect((await row(old))?.deletedAt).toBeNull();
    } finally {
      await updateWorkspace(db(), mara(), { memoryRetentionMaxMonths: null });
    }
    await forget(db(), claude(), old);
  });
});

describe("export size and erase-all, round 2", () => {
  it("keeps every part below the size limit, escaping included, and splits a long version history", async () => {
    const heavy = `"quoted"\n\t${"ä".repeat(20)}`.repeat(9_000);
    const entry = (await remember(db(), claude(), { title: "Heavy export", markdown: "short" })).page;
    await db().update(page).set({ contentMarkdown: heavy }).where(eq(page.id, entry.id));
    const [current] = await db().select().from(page).where(eq(page.id, entry.id));
    const content = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: heavy }] }],
    } as NonNullable<typeof current>["content"];
    await db()
      .insert(pageVersion)
      .values(
        Array.from({ length: 12 }, (_, i) => ({
          pageId: entry.id,
          version: 100 + i,
          title: "Heavy export",
          content,
        })),
      );
    const first = await exportMemory(db(), ines(), { format: "json" });
    expect(first.parts).toBeGreaterThan(1);
    const versions: number[] = [];
    let heads = 0;
    for (let part = 1; part <= first.parts; part++) {
      const exported = await exportMemory(db(), ines(), { format: "json", part });
      // What the API sends: the whole result as JSON, the document escaped once more inside it.
      expect(Buffer.byteLength(JSON.stringify(exported))).toBeLessThan(MAX_EXPORT_PART_BYTES);
      const md = await exportMemory(db(), ines(), { format: "markdown", part });
      expect(Buffer.byteLength(JSON.stringify(md))).toBeLessThan(MAX_EXPORT_PART_BYTES);
      const doc = JSON.parse(exported.content) as MemoryExportDocument;
      for (const e of doc.entries.filter((x) => x.id === entry.id)) {
        if (!e.continued) {
          heads++;
          expect(e.content).toBe(heavy);
        } else expect(e.content).toBe("");
        versions.push(...e.versions.map((v) => v.version).filter((v) => v >= 100));
      }
    }
    expect(heads).toBe(1);
    expect(versions.sort((a, b) => a - b)).toEqual(Array.from({ length: 12 }, (_, i) => 100 + i));
    await forget(db(), claude(), entry.id);
    await deletePage(db(), ines(), entry.id);
  });

  it("erases what exists when the transaction runs, and keeps earlier AI audit rows (no content in them)", async () => {
    await remember(db(), claude(), { title: "Erase early", markdown: "x" });
    await appendAudit(db(), claude(), {
      action: "ai.recall",
      metadata: { withQuery: false, resultCount: 1, private: true, client: "Claude", outcome: "ok" },
    });
    let late = "";
    const racing = raceBeforeTransaction(async () => {
      late = (await remember(db(), claude(), { title: "Erase late", markdown: "x" })).page.id;
    });
    const result = await eraseAllMemory(racing, ines(), { confirm: ERASE_ALL_CONFIRMATION });
    expect(result.deleted).toBeGreaterThanOrEqual(2);
    expect(await row(late)).toBeUndefined();
    const aiRows = await db().select().from(auditLog).where(eq(auditLog.action, "ai.recall"));
    expect(aiRows.length).toBeGreaterThan(0);
    expect(JSON.stringify(aiRows)).not.toMatch(/Erase early|Erase late/);
  });
});

describe("import, round 2", () => {
  it("removes a secret that crosses the length cut before cutting", async () => {
    const filler = "word ".repeat((MAX_IMPORT_ENTRY_CHARS - 10) / 5);
    const result = await commitMemoryImport(db(), ines(), {
      entries: [{ title: "Long import", content: `${filler}DE89 3704 0044 0532 0130 00 end` }],
    });
    expect(result.redacted).toBe(1);
    const stored = await row(result.created[0]?.id as string);
    // Cut to the limit; storing it as Markdown again escapes the brackets of [redacted].
    expect(stored?.contentMarkdown.length).toBeLessThanOrEqual(MAX_IMPORT_ENTRY_CHARS + 4);
    expect(stored?.contentMarkdown).not.toMatch(/DE89|3704/);
    await forget(db(), claude(), result.created[0]?.id as string);
  });
});
