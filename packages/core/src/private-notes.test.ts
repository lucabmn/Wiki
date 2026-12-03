import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { auditLog, member, organization, pageLink, pageVersion, space, user } from "@octavo/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { listActivity } from "./activity.ts";
import { listAudit } from "./audit.ts";
import { createComment, listComments } from "./comments.ts";
import { getFile, uploadFile } from "./files/service.ts";
import type { StorageDriver } from "./files/storage.ts";
import { linksOf } from "./links.ts";
import { forget, getMemorySettings, listMemories, remember, setMemorySettings } from "./memory.ts";
import {
  changedSince,
  createPage,
  deletePage,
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
      visibility: "private",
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

    expect(await getMemorySettings(db, ines)).toEqual({
      aiMemoryEnabled: true,
      workspaceAiMemoryEnabled: true,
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
