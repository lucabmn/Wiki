import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import {
  auditLog,
  member,
  memberSettings,
  organization,
  page,
  pageLink,
  pageVersion,
  searchJob,
  space,
  user,
} from "@octavo/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { listActivity } from "./activity.ts";
import { listAudit } from "./audit.ts";
import { createComment, listComments } from "./comments.ts";
import { getFile, uploadFile } from "./files/service.ts";
import type { StorageDriver } from "./files/storage.ts";
import { linksOf } from "./links.ts";
import {
  countMemoryKinds,
  forget,
  getMemorySettings,
  listMemories,
  memoryTimeline,
  recordMemoryReads,
  remember,
  setMemoryKind,
  setMemorySettings,
  similarMemories,
} from "./memory.ts";
import {
  changedSince,
  createPage,
  deletePage,
  editPage,
  getPage,
  listFavorites,
  listTrash,
  listVersions,
  movePage,
  pageTree,
  recentlyUpdated,
  recentPages,
  recordView,
  restorePage,
  restoreVersion,
  setFavorite,
  trashPage,
  updatePage,
} from "./pages.ts";
import { ALL_SCOPES, type Principal, type Scope, type WorkspaceRole } from "./principal.ts";
import { setPageRestrictions } from "./restrictions.ts";
import { archiveSpace, ensurePersonalSpace, listSpaces, setSpaceMember, updateSpace } from "./spaces.ts";

const ORG = "org_fern";
let handle: DatabaseHandle;

const who = (userId: string, role: WorkspaceRole, extra: Partial<Principal> = {}): Principal => ({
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
const claude = (scopes: Scope[] = [...ALL_SCOPES]) =>
  who("u_ines", "editor", { via: "oauth", scopes, client: "Claude", actorLabel: "Ines via Claude" });
const OTHERS = [mara, jonas, theo];
const memoryStorage: StorageDriver = {
  kind: "fs",
  put: async () => undefined,
  get: async () => null,
  delete: async () => undefined,
};

let wiki = "";
let privateId = "";
let noteId = "";
let handbookId = "";

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  const now = new Date();
  for (const [id, name] of [
    ["u_mara", "Mara"],
    ["u_jonas", "Jonas"],
    ["u_ines", "Ines"],
    ["u_theo", "Theo"],
  ] as const) {
    await db.insert(user).values({ id, name, email: `${id}@example.test` });
  }
  await db.insert(organization).values({ id: ORG, name: "Fernhill", slug: "fernhill", createdAt: now });
  await db.insert(member).values([
    { id: "m1", organizationId: ORG, userId: "u_mara", role: "owner", createdAt: now },
    { id: "m2", organizationId: ORG, userId: "u_jonas", role: "admin", createdAt: now },
    { id: "m3", organizationId: ORG, userId: "u_ines", role: "editor", createdAt: now },
    { id: "m4", organizationId: ORG, userId: "u_theo", role: "viewer", createdAt: now },
  ]);
  // AI memory is opt-in; Ines turned it on.
  await db.insert(memberSettings).values({ organizationId: ORG, userId: "u_ines", aiMemoryEnabled: true });
  await db.insert(space).values({ id: "s_wiki", organizationId: ORG, name: "Handbook", slug: "handbook" });
  wiki = "s_wiki";
  handbookId = (await createPage(db, mara, { spaceId: wiki, title: "Expense policy", markdown: "Receipts." }))
    .id;
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("private space", () => {
  it("is created once on first use, listed first for its owner and locked against sharing", async () => {
    const { db } = handle;
    const [first, again] = await Promise.all([ensurePersonalSpace(db, ines), ensurePersonalSpace(db, ines)]);
    expect(first.id).toBe(again.id);
    expect(first).toMatchObject({
      kind: "personal",
      ownerId: "u_ines",
      defaultAccess: "none",
      role: "editor",
    });
    privateId = first.id;
    expect((await listSpaces(db, ines)).map((s) => s.id)).toEqual([privateId, wiki]);

    await expect(updateSpace(db, ines, privateId, { name: "Shared now" })).rejects.toThrow();
    await expect(updateSpace(db, ines, privateId, { visibility: "workspace" })).rejects.toThrow();
    await expect(archiveSpace(db, ines, privateId)).rejects.toThrow();
    await expect(setSpaceMember(db, ines, privateId, { userId: "u_mara", role: "viewer" })).rejects.toThrow();
    // Workspace owners and admins cannot manage, rename or add themselves to it either.
    for (const other of [mara, jonas]) {
      await expect(
        setSpaceMember(db, other, privateId, { userId: other.userId, role: "editor" }),
      ).rejects.toThrow();
      await expect(archiveSpace(db, other, privateId)).rejects.toThrow();
    }
  });

  it("does not exist for a credential without the notes scope", async () => {
    const wikiOnly = claude(["wiki:read", "wiki:write"]);
    expect((await listSpaces(handle.db, wikiOnly)).map((s) => s.id)).toEqual([wiki]);
    await expect(ensurePersonalSpace(handle.db, wikiOnly)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("keeps notes, links, comments, versions and files away from everyone else", async () => {
    const { db } = handle;
    const note = await createPage(db, ines, {
      spaceId: privateId,
      title: "Salary negotiation prep",
      markdown: "Ask for 10%. Based on [[Expense policy]].",
    });
    noteId = note.id;
    expect(note.wikiLinks).toEqual([{ title: "Expense policy", pageId: handbookId }]);
    await updatePage(db, ines, noteId, { title: "Salary negotiation prep v2", version: note.version });
    await createComment(db, ines, { pageId: noteId, body: "Remember the bonus." });
    await recordView(db, ines, noteId);
    await setFavorite(db, ines, noteId, true);
    const upload = await uploadFile(
      db,
      memoryStorage,
      ines,
      { name: "payslip.pdf", bytes: new TextEncoder().encode("%PDF-1.4 %%EOF"), pageId: noteId },
      { maxBytes: 1_000_000 },
    );

    // The owner sees everything.
    expect((await getPage(db, ines, noteId)).isPrivate).toBe(true);
    expect((await linksOf(db, ines, handbookId)).backlinks.map((l) => l.id)).toEqual([noteId]);
    expect((await getFile(db, ines, upload.id)).id).toBe(upload.id);

    for (const other of OTHERS) {
      await expect(getPage(db, other, noteId)).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(pageTree(db, other, privateId)).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(listComments(db, other, noteId)).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(listVersions(db, other, noteId)).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(getFile(db, other, upload.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(updatePage(db, other, noteId, { title: "Mine", version: 1 })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      await expect(trashPage(db, other, noteId)).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect((await listSpaces(db, other)).map((s) => s.id)).not.toContain(privateId);
      expect((await linksOf(db, other, handbookId)).backlinks).toEqual([]);
      const seen = JSON.stringify([
        await recentlyUpdated(db, other, 50),
        await recentPages(db, other, 50),
        await listFavorites(db, other),
        await listTrash(db, other, 50),
        await changedSince(db, other, new Date(0), 100),
        await listActivity(db, other, { limit: 100 }),
      ]);
      expect(seen).not.toContain(noteId);
      expect(seen).not.toContain("Salary");
    }

    // The audit log that admins read has no trace of what happened in the private space.
    const audit = await listAudit(db, mara, { limit: 200 });
    expect(JSON.stringify(audit.items)).not.toMatch(/Salary|payslip|bonus/);
    expect(JSON.stringify(audit.items)).not.toContain(noteId);
  });

  it("stays hidden after its owner leaves, and is back when they return", async () => {
    const { db } = handle;
    await db.delete(member).where(eq(member.id, "m3"));
    for (const other of OTHERS) {
      await expect(getPage(db, other, noteId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    await db
      .insert(member)
      .values({ id: "m3", organizationId: ORG, userId: "u_ines", role: "editor", createdAt: new Date() });
    expect((await getPage(db, ines, noteId)).title).toBe("Salary negotiation prep v2");
  });

  it("publishes a note into a shared space, but never moves shared pages into it", async () => {
    const { db } = handle;
    await expect(movePage(db, ines, handbookId, { spaceId: privateId, parentId: null })).rejects.toThrow(
      /cannot be moved into a private space/,
    );
    const draft = await createPage(db, ines, {
      spaceId: privateId,
      title: "Travel tips",
      markdown: "Book early.",
    });
    await updatePage(db, claude(), draft.id, {
      markdown: "Book early. Use the rail pass.",
      version: draft.version,
    });
    expect(
      (await db.select().from(pageVersion).where(eq(pageVersion.pageId, draft.id))).length,
    ).toBeGreaterThan(0);
    await createComment(db, ines, { pageId: draft.id, body: "private thought" });

    await movePage(db, ines, draft.id, { spaceId: wiki, parentId: null });
    const published = await getPage(db, mara, draft.id);
    expect(published).toMatchObject({ isPrivate: false, isMemory: false });
    expect(await db.select().from(pageVersion).where(eq(pageVersion.pageId, draft.id))).toEqual([]);
    expect((await listComments(db, mara, draft.id)).comments).toEqual([]);
    const [row] = await db.select().from(auditLog).where(eq(auditLog.action, "page.publish_note"));
    expect(row).toMatchObject({ targetId: draft.id, targetLabel: "Travel tips" });
    expect(row?.metadata).toMatchObject({ from: "private", to: wiki });
  });
});

describe("page links", () => {
  it("follow every write path: update, trash, restore, version restore and permanent delete", async () => {
    const { db } = handle;
    const target = await createPage(db, mara, { spaceId: wiki, title: "Travel policy", markdown: "Trains." });
    const source = await createPage(db, mara, {
      spaceId: wiki,
      title: "Onboarding",
      markdown: `Read [the policy](/pages/${target.id}) and [[expense POLICY]].`,
    });
    const targets = async () =>
      (await db.select().from(pageLink).where(eq(pageLink.sourcePageId, source.id)))
        .map((l) => l.targetPageId)
        .sort();
    expect(await targets()).toEqual([handbookId, target.id].sort());
    expect((await linksOf(db, theo, source.id)).outgoing.map((l) => l.title).sort()).toEqual([
      "Expense policy",
      "Travel policy",
    ]);

    await updatePage(db, jonas, source.id, { markdown: "No links any more.", version: source.version });
    expect(await targets()).toEqual([]);
    const versions = await listVersions(db, mara, source.id);
    await restoreVersion(db, mara, source.id, versions[0]!.id);
    expect(await targets()).toEqual([handbookId, target.id].sort());

    await trashPage(db, mara, target.id);
    expect((await linksOf(db, theo, source.id)).outgoing.map((l) => l.id)).toEqual([handbookId]);
    await restorePage(db, mara, target.id);
    expect((await linksOf(db, theo, source.id)).outgoing).toHaveLength(2);
    await trashPage(db, mara, target.id);
    await deletePage(db, mara, target.id);
    expect(await targets()).toEqual([handbookId]);
  });

  it("leaves unknown [[titles]] as text and prefers the space being written in", async () => {
    const { db } = handle;
    await createPage(db, ines, { spaceId: privateId, title: "Expense policy", markdown: "My own copy." });
    const inPrivate = await createPage(db, ines, {
      spaceId: privateId,
      title: "Links",
      markdown: "[[Expense policy|policy]] and [[Nothing like this]].",
    });
    const own = inPrivate.wikiLinks[0]?.pageId;
    expect(own).not.toBe(handbookId);
    expect(inPrivate.wikiLinks[1]).toEqual({ title: "Nothing like this", pageId: null });
    // Unresolved links stay visible as the typed text (escaped, so they are not Markdown links).
    expect(inPrivate.contentMarkdown).toContain(String.raw`\[\[Nothing like this\]\]`);
    expect(inPrivate.contentMarkdown).toContain(`[policy](/pages/${own})`);
    // Others never resolve to a private page, even with the same title.
    const inWiki = await createPage(db, mara, {
      spaceId: wiki,
      title: "Refs",
      markdown: "[[Expense policy]]",
    });
    expect(inWiki.wikiLinks[0]?.pageId).toBe(handbookId);
  });
});

describe("memory", () => {
  it("creates, merges by title, updates by id and forgets into the trash", async () => {
    const { db } = handle;
    const ai = claude();
    const created = await remember(db, ai, { title: "Answer style", markdown: "Short answers, in German." });
    expect(created).toMatchObject({ outcome: "created", page: { isMemory: true, createdVia: "Claude" } });
    const merged = await remember(db, ai, { title: " answer  STYLE ", markdown: "No emojis." });
    expect(merged).toMatchObject({ outcome: "merged", page: { id: created.page.id } });
    expect(merged.page.contentMarkdown).toMatch(/German[\s\S]*No emojis/);
    const updated = await remember(db, ai, {
      id: created.page.id,
      title: "Style",
      markdown: "Bullet points.",
    });
    expect(updated).toMatchObject({ outcome: "updated", page: { title: "Style" } });
    expect(updated.page.contentMarkdown).not.toContain("German");

    const list = await listMemories(db, ines, { q: "bullet" });
    expect(list).toMatchObject({
      total: 1,
      items: [{ id: created.page.id, firstLine: "Bullet points.", updatedVia: "Claude" }],
    });
    // Memories stay out of the workspace-wide "recently updated" list, even for their owner.
    expect(JSON.stringify(await recentlyUpdated(db, ines, 50))).not.toContain(created.page.id);
    for (const other of OTHERS) {
      expect(await listMemories(db, other, {})).toMatchObject({ total: 0 });
      await expect(forget(db, other, created.page.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        remember(db, other, { id: created.page.id, title: "x", markdown: "x" }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    }

    await expect(forget(db, ai, noteId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await forget(db, ai, created.page.id);
    expect((await listMemories(db, ines, {})).total).toBe(0);
    expect((await listTrash(db, ines, 50)).map((p) => p.id)).toContain(created.page.id);
  });

  it("needs the notes scope and both memory switches for AI writes; the app is never blocked", async () => {
    const { db } = handle;
    await expect(
      remember(db, claude(["wiki:read", "wiki:write"]), { title: "x", markdown: "x" }),
    ).rejects.toThrow();
    // Wiki write access is not needed for the private space.
    const notesOnly = claude(["wiki:read", "notes"]);
    expect((await remember(db, notesOnly, { title: "Notes only", markdown: "ok" })).outcome).toBe("created");

    expect(await getMemorySettings(db, ines)).toMatchObject({
      aiMemoryEnabled: true,
      workspaceAiMemoryEnabled: true,
      choice: "on",
    });
    await expect(setMemorySettings(db, claude(), { aiMemoryEnabled: false })).rejects.toThrow();
    await setMemorySettings(db, ines, { aiMemoryEnabled: false });
    await expect(remember(db, claude(), { title: "x", markdown: "x" })).rejects.toMatchObject({
      details: { reason: "memoryOffPerson" },
    });
    // The person themselves can still write notes in the app.
    await createPage(db, ines, { spaceId: privateId, title: "Manual note", markdown: "fine" });
    await setMemorySettings(db, ines, { aiMemoryEnabled: true });
    const [setting] = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "settings.ai_memory_personal"));
    expect(setting).toBeDefined();
  });
});

describe("memory kinds, links, timeline and usage", () => {
  const ai = claude();
  const ids: Record<string, string> = {};

  it("stores kinds, keeps them on updates without one, and filters and counts by kind", async () => {
    const { db } = handle;
    const pref = await remember(db, ai, {
      title: "Kindtest tone",
      markdown: "kindtest Calm.",
      kind: "preference",
    });
    expect(pref.page.memoryKind).toBe("preference");
    ids.pref = pref.page.id;
    const untyped = await remember(db, ai, { title: "Kindtest misc", markdown: "kindtest Misc." });
    expect(untyped.page.memoryKind).toBeNull();
    ids.misc = untyped.page.id;

    const updated = await remember(db, ai, {
      id: ids.pref,
      title: "Kindtest tone",
      markdown: "kindtest Calmer.",
    });
    expect(updated.page.memoryKind).toBe("preference");
    const merged = await remember(db, ai, { title: "kindtest TONE", markdown: "More.", kind: "decision" });
    expect(merged).toMatchObject({ outcome: "merged", page: { id: ids.pref, memoryKind: "decision" } });

    const decisions = await listMemories(db, ines, { q: "kindtest", kind: "decision" });
    expect(decisions.items.map((m) => [m.id, m.kind])).toEqual([[ids.pref, "decision"]]);
    expect((await listMemories(db, ines, { q: "kindtest", kind: "untyped" })).items.map((m) => m.id)).toEqual(
      [ids.misc],
    );
    expect(await countMemoryKinds(db, ines, { q: "kindtest" })).toEqual({
      preference: 0,
      fact: 0,
      decision: 1,
      status: 0,
      pitfall: 0,
      howto: 0,
      handoff: 0,
      untyped: 1,
    });

    // From the app: set and clear, without a new version or a new updatedAt.
    const [before] = await db.select().from(page).where(eq(page.id, ids.misc));
    expect(await setMemoryKind(db, ines, ids.misc, "status")).toEqual({ id: ids.misc, kind: "status" });
    const [after] = await db.select().from(page).where(eq(page.id, ids.misc));
    expect(after).toMatchObject({
      memoryKind: "status",
      version: before?.version,
      updatedAt: before?.updatedAt,
    });
    expect(await setMemoryKind(db, ines, ids.misc, null)).toEqual({ id: ids.misc, kind: null });
    await expect(setMemoryKind(db, ai, ids.misc, "fact")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(setMemoryKind(db, ines, noteId, "fact")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("lists links to readable live pages only, at most five per entry, with the total", async () => {
    const { db } = handle;
    const titles = ["Link A", "Link B", "Link C", "Link D", "Link E", "Link F", "Link G"];
    const targets: string[] = [];
    for (const title of titles) {
      targets.push((await createPage(db, mara, { spaceId: wiki, title, markdown: "x" })).id);
    }
    const linked = await remember(db, ai, {
      title: "Linktest",
      markdown: titles.map((t) => `[[${t}]]`).join(" "),
      kind: "fact",
    });
    ids.linked = linked.page.id;
    // One target becomes invisible to Ines, another goes to the trash.
    await setPageRestrictions(db, mara, targets[0] as string, {
      view: [{ type: "user", id: "u_mara" }],
      edit: [],
    });
    await trashPage(db, mara, targets[1] as string);

    const [entry] = (await listMemories(db, ines, { q: "Linktest" })).items;
    expect(entry?.linkCount).toBe(5);
    expect(entry?.links).toEqual(
      ["Link C", "Link D", "Link E", "Link F", "Link G"].map((title, i) => ({
        id: targets[i + 2],
        title,
        isPrivate: false,
        isMemory: false,
      })),
    );
    const [stored] = await db.select().from(page).where(eq(page.id, ids.linked));
    expect(entry?.tokens).toBe(Math.ceil((stored?.contentMarkdown.length ?? 0) / 4));
  });

  it("shows the entries created around one, oldest first, with sensible edges", async () => {
    const { db } = handle;
    for (const n of [1, 2, 3, 4, 5]) {
      const kind = n === 1 || n === 5 ? "decision" : "status";
      const { page: row } = await remember(db, ai, { title: `Timeline ${n}`, markdown: `Step ${n}.`, kind });
      await db
        .update(page)
        .set({ createdAt: new Date(`2020-01-0${n}T10:00:00Z`) })
        .where(eq(page.id, row.id));
      ids[`t${n}`] = row.id;
    }
    const titles = (list: { title: string }[]) => list.map((m) => m.title);
    const mid = await memoryTimeline(db, ines, { around: ids.t3 as string, before: 1, after: 1 });
    expect([titles(mid.before), mid.anchor.title, titles(mid.after)]).toEqual([
      ["Timeline 2"],
      "Timeline 3",
      ["Timeline 4"],
    ]);
    const first = await memoryTimeline(db, ines, { around: ids.t1 as string });
    expect([titles(first.before), titles(first.after)]).toEqual([
      [],
      ["Timeline 2", "Timeline 3", "Timeline 4"],
    ]);
    const last = await memoryTimeline(db, ines, { around: ids.t5 as string, before: 50, after: 0 });
    expect(titles(last.before)).toEqual(["Timeline 1", "Timeline 2", "Timeline 3", "Timeline 4"]);
    expect(last.after).toEqual([]);
    const decisions = await memoryTimeline(db, ines, {
      around: ids.t3 as string,
      kind: "decision",
      before: 3,
      after: 1,
    });
    expect([titles(decisions.before), titles(decisions.after)]).toEqual([["Timeline 1"], ["Timeline 5"]]);

    await expect(memoryTimeline(db, ines, { around: noteId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await forget(db, ai, ids.t2 as string);
    await expect(memoryTimeline(db, ines, { around: ids.t2 as string })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(titles((await memoryTimeline(db, ines, { around: ids.t3 as string, before: 1 })).before)).toEqual([
      "Timeline 1",
    ]);
  });

  it("records AI reads without a new version, a new updatedAt or re-indexing", async () => {
    const { db } = handle;
    const id = ids.linked as string;
    const state = async () => ({
      row: (await db.select().from(page).where(eq(page.id, id)))[0],
      versions: (await db.select().from(pageVersion).where(eq(pageVersion.pageId, id))).length,
      job: (await db.select().from(searchJob).where(eq(searchJob.pageId, id)))[0] ?? null,
    });
    const before = await state();
    await recordMemoryReads(db, ai, [id, id, noteId, handbookId]);
    await recordMemoryReads(db, ai, [id]);
    const after = await state();
    expect(after.row).toMatchObject({
      memoryReadCount: 2,
      version: before.row?.version,
      updatedAt: before.row?.updatedAt,
    });
    expect(after.row?.memoryReadAt).toBeInstanceOf(Date);
    expect(after.versions).toBe(before.versions);
    expect(after.job).toEqual(before.job);
    // Notes and wiki pages are not memories: nothing recorded.
    const [note] = await db.select().from(page).where(eq(page.id, noteId));
    expect(note?.memoryReadCount).toBe(0);
    const [listed] = (await listMemories(db, ines, { q: "Linktest" })).items;
    expect(listed).toMatchObject({ readCount: 2, lastReadAt: after.row?.memoryReadAt });
  });

  it("removes secrets before storing and refuses entries that would be empty", async () => {
    const { db } = handle;
    const key = `ghp_${"a1B2c3D4e5".repeat(4)}`;
    const saved = await remember(db, ai, {
      title: "CI access",
      markdown: `The CI uses ${key}. <private>Backup code 1234-5678</private>Rotate it yearly.`,
    });
    expect(saved.redacted).toBe(2);
    const updated = await remember(db, ai, {
      id: saved.page.id,
      title: "CI access",
      markdown: `Token rotated; password: Winter2026! is gone.`,
    });
    expect(updated.redacted).toBe(1);
    const stored = JSON.stringify([
      await db.select().from(page).where(eq(page.id, saved.page.id)),
      await db.select().from(pageVersion).where(eq(pageVersion.pageId, saved.page.id)),
    ]);
    expect(stored).not.toContain(key);
    expect(stored).not.toMatch(/Backup code|Winter2026/);
    expect(stored).toContain("[redacted]");

    await expect(
      remember(db, ai, { title: "Secret", markdown: "<private>all of it</private>" }),
    ).rejects.toMatchObject({ code: "INVALID", details: { redacted: 1 } });
    await expect(remember(db, ai, { title: key, markdown: "What it is for." })).rejects.toMatchObject({
      code: "INVALID",
    });
  });

  it("removes secrets from AI edits of a memory on every write path, but not from people or other pages", async () => {
    const { db } = handle;
    const key = `ghp_${"z9Y8x7W6v5".repeat(4)}`;
    const { page: memory } = await remember(db, ai, { title: "Deploy access", markdown: "Ask Jonas." });

    const edited = await editPage(db, ai, memory.id, {
      mode: "append",
      markdown: `Uses ${key} for the registry.`,
      title: `Deploy access password: Winter2026!`,
    });
    expect(edited.redacted).toBe(2);
    expect(edited.title).toBe("Deploy access password: [redacted]");

    const viaUpdate = await updatePage(db, ai, memory.id, {
      version: edited.version,
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: `token: ${key}` },
              {
                type: "text",
                text: "callback",
                marks: [{ type: "link", attrs: { href: "https://x.test/cb?token=a1b2c3d4e5f6" } }],
              },
            ],
          },
        ],
      },
    });
    expect(viaUpdate.redacted).toBe(2);
    const viaMarkdown = await updatePage(db, ai, memory.id, {
      version: viaUpdate.version,
      markdown: `Registry login: ${key}`,
    });
    expect(viaMarkdown.redacted).toBe(1);

    const stored = JSON.stringify([
      await db.select().from(page).where(eq(page.id, memory.id)),
      await db.select().from(pageVersion).where(eq(pageVersion.pageId, memory.id)),
    ]);
    expect(stored).not.toContain(key);
    expect(stored).not.toMatch(/Winter2026|a1b2c3d4e5f6/);

    await expect(
      editPage(db, ai, memory.id, { mode: "replace", markdown: `<private>${key}</private>` }),
    ).rejects.toMatchObject({ code: "INVALID", details: { redacted: 1 } });

    // The person in the app, and AI edits of private notes that are not memories, are stored as written.
    const byPerson = await editPage(db, ines, memory.id, { mode: "append", markdown: `token: ${key}` });
    expect(byPerson.redacted).toBe(0);
    expect(byPerson.contentMarkdown).toContain(key);
    const note = await createPage(db, ines, { spaceId: privateId, title: "Plain note", markdown: "x" });
    const aiNote = await editPage(db, ai, note.id, { mode: "append", markdown: `token: ${key}` });
    expect(aiNote.redacted).toBe(0);
    expect(aiNote.contentMarkdown).toContain(key);
  });

  it("points out similar entries when it creates one, not when it updates or merges", async () => {
    const { db } = handle;
    const first = await remember(db, ai, { title: "Report format preferences", markdown: "Bullets." });
    const similar = await remember(db, ai, { title: "Preferences for report formats", markdown: "Tables." });
    expect(similar).toMatchObject({
      outcome: "created",
      similar: [{ id: first.page.id, title: "Report format preferences" }],
    });
    expect((await remember(db, ai, { title: "Holiday plans", markdown: "Lisbon." })).similar).toEqual([]);
    expect((await remember(db, ai, { title: "report format preferences", markdown: "x" })).similar).toEqual(
      [],
    );
    expect(await similarMemories(db, mara, "Report format preferences")).toEqual([]);
  });

  it("keeps kinds, links, timelines and reads of a memory away from everyone else", async () => {
    const { db } = handle;
    const id = ids.linked as string;
    for (const other of OTHERS) {
      expect(await listMemories(db, other, {})).toMatchObject({ total: 0, items: [] });
      expect(Object.values(await countMemoryKinds(db, other, {})).every((n) => n === 0)).toBe(true);
      await expect(memoryTimeline(db, other, { around: id })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(setMemoryKind(db, other, id, "pitfall")).rejects.toMatchObject({ code: "NOT_FOUND" });
      await recordMemoryReads(db, other, [id]);
    }
    const [row] = await db.select().from(page).where(eq(page.id, id));
    expect(row).toMatchObject({ memoryKind: "fact", memoryReadCount: 2 });
  });

  it("drops kind and read counts when a memory is published as a note", async () => {
    const { db } = handle;
    const id = ids.linked as string;
    await movePage(db, ines, id, { spaceId: wiki, parentId: null });
    const [row] = await db.select().from(page).where(eq(page.id, id));
    expect(row).toMatchObject({ isMemory: false, memoryKind: null, memoryReadAt: null, memoryReadCount: 0 });
    // A kind without the memory flag is impossible in the database.
    await expect(db.update(page).set({ memoryKind: "fact" }).where(eq(page.id, id))).rejects.toThrow();
  });
});
