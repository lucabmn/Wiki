import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { auditLog, member, organization, page, space, spaceGrant, user } from "@octavo/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { listActivity } from "./activity.ts";
import { createComment, deleteComment, listComments, setCommentResolved, updateComment } from "./comments.ts";
import { createPage, listTrash, trashPage, updatePage } from "./pages.ts";
import { ALL_SCOPES, type Principal, type WorkspaceRole } from "./principal.ts";

let handle: DatabaseHandle;
const ORG = "org_c";
const who = (id: string, role: WorkspaceRole): Principal => ({
  userId: id,
  organizationId: ORG,
  role,
  via: "session",
  scopes: ALL_SCOPES,
  actorLabel: id,
});
const admin = who("u_admin", "admin");
const editor = who("u_editor", "editor");
const viewer = who("u_viewer", "viewer");
const outsider: Principal = { ...viewer, userId: "u_other", organizationId: "org_other" };

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  for (const p of [admin, editor, viewer]) {
    await db.insert(user).values({ id: p.userId, name: p.userId, email: `${p.userId}@example.test` });
  }
  await db.insert(organization).values({ id: ORG, name: "C", slug: "c", createdAt: new Date() });
  for (const p of [admin, editor, viewer]) {
    await db.insert(member).values({
      id: `m_${p.userId}`,
      organizationId: ORG,
      userId: p.userId,
      role: p.role,
      createdAt: new Date(),
    });
  }
  await db.insert(space).values([
    { id: "s_open", organizationId: ORG, name: "Open", slug: "open" },
    { id: "s_private", organizationId: ORG, name: "Private", slug: "private", defaultAccess: "none" },
  ]);
  await db
    .insert(spaceGrant)
    .values({ spaceId: "s_private", subjectType: "user", subjectId: editor.userId, level: "edit" });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("comments", () => {
  it("lets viewers comment, keeps replies one level deep and guards edits", async () => {
    const { db } = handle;
    const target = await createPage(db, editor, { spaceId: "s_open", title: "Handbook" });
    const root = await createComment(db, viewer, { pageId: target.id, body: "  Is this current?  " });
    expect(root.body).toBe("Is this current?");
    const reply = await createComment(db, editor, { pageId: target.id, body: "Yes", parentId: root.id });
    const nested = await createComment(db, viewer, { pageId: target.id, body: "Thanks", parentId: reply.id });
    expect(nested.parentId).toBe(root.id);

    await expect(updateComment(db, editor, root.id, { body: "hijack" })).rejects.toThrow(/own comments/);
    await expect(deleteComment(db, editor, root.id)).rejects.toThrow(/own comments/);
    await updateComment(db, viewer, root.id, { body: "Is this still current?" });
    await expect(createComment(db, viewer, { pageId: target.id, body: "   " })).rejects.toThrow(/Write/);

    const thread = await listComments(db, viewer, target.id);
    expect(thread.canComment).toBe(true);
    expect(thread.canModerate).toBe(false);
    expect(thread.comments.map((c) => [c.body, c.canEdit])).toEqual([
      ["Is this still current?", true],
      ["Yes", false],
      ["Thanks", true],
    ]);

    await setCommentResolved(db, editor, root.id, true);
    await expect(setCommentResolved(db, editor, reply.id, true)).rejects.toThrow(/thread/);
    expect((await listComments(db, admin, target.id)).canModerate).toBe(true);
    await deleteComment(db, admin, root.id);
    expect((await listComments(db, viewer, target.id)).comments).toEqual([]);

    const audits = await db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(and(eq(auditLog.organizationId, ORG), eq(auditLog.targetId, target.id)));
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(["comment.create", "comment.update", "comment.resolve", "comment.delete"]),
    );
  });

  it("hides private pages from non-members and other workspaces", async () => {
    const { db } = handle;
    const secret = await createPage(db, editor, { spaceId: "s_private", title: "Secret" });
    await expect(listComments(db, viewer, secret.id)).rejects.toThrow(/not found/);
    await expect(createComment(db, viewer, { pageId: secret.id, body: "hi" })).rejects.toThrow(/not found/);
    await expect(listComments(db, outsider, secret.id)).rejects.toThrow(/not found/);
  });
});

describe("activity", () => {
  it("lists page events only from spaces the viewer can read", async () => {
    const { db } = handle;
    const open = await createPage(db, editor, { spaceId: "s_open", title: "Release process" });
    const hidden = await createPage(db, editor, { spaceId: "s_private", title: "Firewall rules" });
    await createComment(db, editor, { pageId: hidden.id, body: "Rotate keys" });
    await createComment(db, viewer, { pageId: open.id, body: "Looks good" });
    // An edit well after creation shows up as "updated".
    const later = new Date(Date.now() + 5 * 60_000);
    await updatePage(db, editor, open.id, { version: open.version, title: "Release process v2" });
    await db.update(page).set({ updatedAt: later }).where(eq(page.id, open.id));
    const gone = await createPage(db, editor, { spaceId: "s_open", title: "Old page" });
    await trashPage(db, editor, gone.id);

    const forViewer = await listActivity(db, viewer, { limit: 100 });
    expect(forViewer.some((e) => e.page.id === hidden.id)).toBe(false);
    const types = (id: string) => forViewer.filter((e) => e.page.id === id).map((e) => e.type);
    expect(types(open.id)).toEqual(expect.arrayContaining(["created", "commented", "updated"]));
    expect(types(gone.id)).toEqual(expect.arrayContaining(["created", "trashed"]));
    expect(forViewer.find((e) => e.type === "trashed")?.page.trashed).toBe(true);
    expect(forViewer.map((e) => e.at.getTime())).toEqual(
      [...forViewer.map((e) => e.at.getTime())].sort((a, b) => b - a),
    );

    const forEditor = await listActivity(db, editor, { limit: 100 });
    expect(forEditor.some((e) => e.page.id === hidden.id && e.type === "commented")).toBe(true);
    expect(await listActivity(db, outsider)).toEqual([]);
  });
});

describe("trash listing", () => {
  it("shows editors the root of a trashed subtree and shows viewers nothing", async () => {
    const { db } = handle;
    const root = await createPage(db, editor, { spaceId: "s_open", title: "Archive root" });
    await createPage(db, editor, { spaceId: "s_open", title: "Archive child", parentId: root.id });
    await trashPage(db, editor, root.id);
    const titles = (await listTrash(db, editor)).map((p) => p.title);
    expect(titles).toContain("Archive root");
    expect(titles).not.toContain("Archive child");
    expect(await listTrash(db, viewer)).toEqual([]);
  });
});
