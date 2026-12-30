import type { Database } from "@octavo/db";
import { type AccessLevel, comment, user } from "@octavo/db/schema";
import { and, asc, eq, or } from "drizzle-orm";
import { assert, canComment, canEditPage, canManageWorkspace } from "./access.ts";
import { type AuditEntry, appendAudit, type RequestMeta } from "./audit.ts";
import { peopleInText } from "./chips.ts";
import { invalid, notFound } from "./errors.ts";
import { notifyAboutPage } from "./notices.ts";
import { loadPage } from "./pages.ts";
import { pageReaders } from "./people.ts";
import { type Principal, workspacePolicy } from "./principal.ts";

export const COMMENT_MAX_LENGTH = 5000;

export type CommentItem = {
  id: string;
  pageId: string;
  parentId: string | null;
  body: string;
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  author: { id: string; name: string; image: string | null } | null;
  canEdit: boolean;
  canDelete: boolean;
};

export type CommentThread = {
  comments: CommentItem[];
  canComment: boolean;
  canModerate: boolean;
  /** Page editors may resolve any thread. */
  canEditPage: boolean;
};

/** Workspace owners/admins and space managers may delete anyone's comment. */
function canModerate(principal: Principal, level: AccessLevel): boolean {
  return canManageWorkspace(principal) || (level === "manage" && principal.via === "session");
}

/** The page (it must be readable, restrictions included) and what the caller may do on it. */
async function pageAccess(db: Database, principal: Principal, pageId: string) {
  const access = await loadPage(db, principal, pageId);
  const { page: p, space: s } = access;
  return {
    page: { id: p.id, title: p.title, spaceId: p.spaceId, kind: s.kind, authors: [p.createdBy, p.updatedBy] },
    role: access.level,
    canEditPage: canEditPage(access, principal),
  };
}

/** Comments on private notes are the owner's own business: never in the admins' audit log. */
async function auditComment(
  db: Database,
  principal: Principal,
  target: { kind: string },
  entry: AuditEntry,
  meta?: RequestMeta,
) {
  if (target.kind === "personal") return;
  await appendAudit(db, principal, entry, meta);
}

type CommentTarget = Awaited<ReturnType<typeof pageAccess>>["page"];

/**
 * Tells the people a comment names, and (for a new one) whoever wrote the page or in the thread. Only people
 * who can read the page, each with one notice. Never throws, a notice must not fail the comment.
 */
async function notifyAboutComment(
  db: Database,
  principal: Principal,
  target: CommentTarget,
  input: { mentioned: string[]; threadId?: string | null; isNew: boolean },
) {
  if (target.kind === "personal") return;
  try {
    const { threadId } = input;
    const thread = threadId
      ? await db
          .selectDistinct({ id: comment.authorId })
          .from(comment)
          .where(or(eq(comment.id, threadId), eq(comment.parentId, threadId)))
      : [];
    const involved = input.isNew ? [...target.authors, ...thread.map((row) => row.id)] : [];
    const ids = [...new Set([...input.mentioned, ...involved])].filter(
      (id): id is string => id !== null && id !== principal.userId,
    );
    const readers = await pageReaders(db, principal.organizationId, target.id, { ids });
    if (!readers.length) return;
    const actor = { id: principal.userId, name: (await workspacePolicy(db, principal)).personName };
    const base = { organizationId: principal.organizationId, pageId: target.id, actor };
    const named = new Set(input.mentioned);
    const userIds = (mentioned: boolean) =>
      readers.filter((person) => named.has(person.id) === mentioned).map((person) => person.id);
    await notifyAboutPage(db, { ...base, kind: "page.mention", userIds: userIds(true), inComment: true });
    await notifyAboutPage(db, { ...base, kind: "comment.new", userIds: userIds(false) });
  } catch (error) {
    console.warn("[octavo] notice skipped", error);
  }
}

async function loadComment(db: Database, principal: Principal, id: string) {
  const [row] = await db
    .select()
    .from(comment)
    .where(and(eq(comment.id, id), eq(comment.organizationId, principal.organizationId)))
    .limit(1);
  if (!row) throw notFound("comment");
  const access = await pageAccess(db, principal, row.pageId);
  return { comment: row, ...access };
}

function cleanBody(body: string): string {
  const text = body.replace(/\r\n?/g, "\n").trim();
  if (!text) throw invalid("comment.empty", "Write something before posting.");
  if (text.length > COMMENT_MAX_LENGTH) {
    throw invalid("comment.too_long", `Comments can be at most ${COMMENT_MAX_LENGTH} characters.`, {
      max: COMMENT_MAX_LENGTH,
    });
  }
  return text;
}

/** All comments on a page, oldest first; replies carry their thread's `parentId`. */
export async function listComments(
  db: Database,
  principal: Principal,
  pageId: string,
): Promise<CommentThread> {
  const { role, canEditPage: editor } = await pageAccess(db, principal, pageId);
  const moderate = canModerate(principal, role);
  const rows = await db
    .select({ comment, authorName: user.name, authorImage: user.image })
    .from(comment)
    .leftJoin(user, eq(user.id, comment.authorId))
    .where(eq(comment.pageId, pageId))
    .orderBy(asc(comment.createdAt));
  const writable = canComment(role, principal);
  return {
    canComment: writable,
    canModerate: moderate && writable,
    canEditPage: editor,
    comments: rows.map(({ comment: c, authorName, authorImage }) => {
      const own = c.authorId === principal.userId;
      return {
        id: c.id,
        pageId: c.pageId,
        parentId: c.parentId,
        body: c.body,
        resolvedAt: c.resolvedAt,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        author: c.authorId && authorName ? { id: c.authorId, name: authorName, image: authorImage } : null,
        canEdit: own && writable,
        canDelete: writable && (own || moderate),
      };
    }),
  };
}

export async function createComment(
  db: Database,
  principal: Principal,
  input: { pageId: string; body: string; parentId?: string | null },
  meta?: RequestMeta,
) {
  const { page: target, role } = await pageAccess(db, principal, input.pageId);
  assert(canComment(role, principal), "comment.not_allowed", "You cannot comment on this page.");
  const body = cleanBody(input.body);
  let parentId: string | null = null;
  if (input.parentId) {
    const [parent] = await db
      .select({ id: comment.id, pageId: comment.pageId, parentId: comment.parentId })
      .from(comment)
      .where(eq(comment.id, input.parentId))
      .limit(1);
    if (!parent || parent.pageId !== target.id)
      throw invalid("comment.parent_elsewhere", "That comment is not on this page.");
    // Replies are one level deep: a reply to a reply joins the same thread.
    parentId = parent.parentId ?? parent.id;
  }
  const [created] = await db
    .insert(comment)
    .values({
      pageId: target.id,
      organizationId: principal.organizationId,
      authorId: principal.userId,
      parentId,
      body,
    })
    .returning();
  if (!created) throw new Error("Comment insert returned no row");
  await auditComment(
    db,
    principal,
    target,
    {
      action: "comment.create",
      target: { type: "page", id: target.id, label: target.title },
      metadata: { commentId: created.id, reply: parentId !== null },
    },
    meta,
  );
  await notifyAboutComment(db, principal, target, {
    mentioned: peopleInText(body),
    threadId: parentId,
    isNew: true,
  });
  return created;
}

export async function updateComment(
  db: Database,
  principal: Principal,
  id: string,
  input: { body: string },
  meta?: RequestMeta,
) {
  const { comment: current, page: target, role } = await loadComment(db, principal, id);
  assert(
    current.authorId === principal.userId && canComment(role, principal),
    "comment.edit_own_only",
    "You can only edit your own comments.",
  );
  const body = cleanBody(input.body);
  const [updated] = await db
    .update(comment)
    .set({ body, updatedAt: new Date() })
    .where(eq(comment.id, id))
    .returning();
  await auditComment(
    db,
    principal,
    target,
    {
      action: "comment.update",
      target: { type: "page", id: target.id, label: target.title },
      metadata: { commentId: id },
    },
    meta,
  );
  const before = new Set(peopleInText(current.body));
  await notifyAboutComment(db, principal, target, {
    mentioned: peopleInText(body).filter((person) => !before.has(person)),
    isNew: false,
  });
  return updated;
}

/** Deletes a comment; a thread's replies go with it. */
export async function deleteComment(db: Database, principal: Principal, id: string, meta?: RequestMeta) {
  const { comment: current, page: target, role } = await loadComment(db, principal, id);
  const own = current.authorId === principal.userId;
  assert(
    canComment(role, principal) && (own || canModerate(principal, role)),
    "comment.delete_own_only",
    "You can only delete your own comments.",
  );
  await db.delete(comment).where(eq(comment.id, id));
  await auditComment(
    db,
    principal,
    target,
    {
      action: "comment.delete",
      target: { type: "page", id: target.id, label: target.title },
      metadata: { commentId: id, authorId: current.authorId },
    },
    meta,
  );
}

/** Resolving closes a whole thread. The author, page editors and moderators may do it. */
export async function setCommentResolved(
  db: Database,
  principal: Principal,
  id: string,
  resolved: boolean,
  meta?: RequestMeta,
) {
  const { comment: current, page: target, role, canEditPage: editor } = await loadComment(db, principal, id);
  if (current.parentId) throw invalid("comment.resolve_reply", "Resolve the thread, not a single reply.");
  assert(
    canComment(role, principal) &&
      (current.authorId === principal.userId || editor || canModerate(principal, role)),
    "comment.resolve_not_allowed",
    "You cannot resolve this thread.",
  );
  const [updated] = await db
    .update(comment)
    .set({ resolvedAt: resolved ? new Date() : null })
    .where(eq(comment.id, id))
    .returning();
  await auditComment(
    db,
    principal,
    target,
    {
      action: resolved ? "comment.resolve" : "comment.reopen",
      target: { type: "page", id: target.id, label: target.title },
      metadata: { commentId: id },
    },
    meta,
  );
  return updated;
}
