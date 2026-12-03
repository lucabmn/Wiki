import type { Database } from "@octavo/db";
import {
  comment,
  favorite,
  page,
  pageVersion,
  recentPage,
  searchJob,
  type SpaceKind,
  space,
  spaceMember,
  user,
  type TiptapNode,
} from "@octavo/db/schema";
import { and, desc, eq, gt, inArray, isNotNull, isNull, ne, type SQL, sql } from "drizzle-orm";
import {
  assert,
  assertAiMayWrite,
  canEditPages,
  canReadSpace,
  effectiveSpaceRole,
  readableSpaceCondition,
  type SpaceRole,
  spaceRoleFor,
} from "./access.ts";
import { appendAudit, type AuditEntry, type RequestMeta } from "./audit.ts";
import { conflict, invalid, notFound } from "./errors.ts";
import { type PageLinks, linksOf, syncPageLinks } from "./links.ts";
import { emptyDoc, excerptOf, markdownToTiptap, tiptapToMarkdown } from "./markdown.ts";
import { positionBetween } from "./ordering.ts";
import { applyContentEdit, type EditMode } from "./page-edit.ts";
import type { Principal } from "./principal.ts";
import { slugify } from "./slug.ts";
import { listSpaces } from "./spaces.ts";
import { type ResolvedWikiLink, resolveWikiLinks } from "./wikilinks.ts";

export type Page = typeof page.$inferSelect;
type SpaceRow = typeof space.$inferSelect;

/** Fractional keys must compare byte-wise regardless of the database collation. */
const byPosition = sql`${page.position} collate "C"`;

/** A new snapshot is written when the last one is older than this or came from someone else. */
const SNAPSHOT_INTERVAL_MS = 10 * 60 * 1000;

const summaryColumns = {
  id: page.id,
  spaceId: page.spaceId,
  parentId: page.parentId,
  title: page.title,
  icon: page.icon,
  position: page.position,
  status: page.status,
  isMemory: page.isMemory,
  updatedAt: page.updatedAt,
};

export type PageSummary = {
  id: string;
  spaceId: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  position: string;
  status: "draft" | "published";
  /** An AI memory entry (only in a private space). */
  isMemory: boolean;
  updatedAt: Date;
};

const isPersonal = (s: { kind: SpaceKind }) => s.kind === "personal";

/**
 * The audit log is read by admins. Changes inside a private space are the person's own business, so they
 * are not recorded there at all (AI access to private notes is still recorded by the MCP layer, unlabelled).
 */
async function auditPage(
  db: Database,
  principal: Principal,
  where: { kind: SpaceKind },
  entry: AuditEntry,
  meta?: RequestMeta,
) {
  if (isPersonal(where)) return;
  await appendAudit(db, principal, entry, meta);
}

/** One query: the page, its space and the caller's membership there. Invisible pages are "not found". */
async function loadPage(db: Database, principal: Principal, id: string, opts: { trashed?: boolean } = {}) {
  const [row] = await db
    .select({ page, space, membership: spaceMember.role })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .leftJoin(spaceMember, and(eq(spaceMember.spaceId, space.id), eq(spaceMember.userId, principal.userId)))
    .where(
      and(
        eq(page.id, id),
        eq(page.organizationId, principal.organizationId),
        opts.trashed ? isNotNull(page.deletedAt) : isNull(page.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw notFound("Page");
  const role = effectiveSpaceRole(principal, row.space, row.membership ?? null);
  if (!canReadSpace(role, principal, row.space.kind)) throw notFound("Page");
  return { page: row.page, role: role as SpaceRole, space: row.space };
}

/** Edit rights on a loaded page, including the AI switches for its area. */
async function assertCanEdit(
  db: Database,
  principal: Principal,
  role: SpaceRole,
  sp: SpaceRow,
  message: string,
) {
  // The AI switches first: their message says what to turn on, which is more useful than "cannot edit".
  await assertAiMayWrite(db, principal, sp.kind);
  assert(canEditPages(role, principal, sp.kind), message);
}

async function enqueueIndex(db: Database, pageIds: string[], reason: string) {
  if (!pageIds.length) return;
  const queuedAt = new Date();
  await db
    .insert(searchJob)
    .values(pageIds.map((pageId) => ({ pageId, reason, queuedAt, attempts: 0 })))
    .onConflictDoUpdate({
      target: searchJob.pageId,
      set: { reason, queuedAt, attempts: 0, lockedAt: null, lastError: null },
    });
}

function derived(content: TiptapNode) {
  return { content, contentMarkdown: tiptapToMarkdown(content), excerpt: excerptOf(content) };
}

async function siblings(db: Database, spaceId: string, parentId: string | null, excludeId?: string) {
  return db
    .select({ id: page.id, position: page.position })
    .from(page)
    .where(
      and(
        eq(page.spaceId, spaceId),
        parentId ? eq(page.parentId, parentId) : isNull(page.parentId),
        isNull(page.deletedAt),
        excludeId ? ne(page.id, excludeId) : undefined,
      ),
    )
    .orderBy(byPosition);
}

/** Position for a page placed after `afterId` (null = first) or, when undefined, at the end. */
async function positionFor(
  db: Database,
  spaceId: string,
  parentId: string | null,
  placement: { afterId?: string | null | undefined; beforeId?: string | null | undefined },
  excludeId?: string,
): Promise<string> {
  const list = await siblings(db, spaceId, parentId, excludeId);
  let index = list.length; // insert before list[index]
  if (placement.beforeId) {
    index = list.findIndex((s) => s.id === placement.beforeId);
    if (index < 0) throw invalid("The page to place before is not a sibling.");
  } else if (placement.afterId !== undefined) {
    index = placement.afterId === null ? 0 : list.findIndex((s) => s.id === placement.afterId) + 1;
    if (index === 0 && placement.afterId !== null) throw invalid("The page to place after is not a sibling.");
  }
  return positionBetween(list[index - 1]?.position ?? null, list[index]?.position ?? null);
}

async function assertParent(db: Database, spaceId: string, parentId: string | null, movingId?: string) {
  let current = parentId;
  while (current) {
    if (current === movingId) throw invalid("A page cannot be moved inside itself.");
    const [row] = await db
      .select({ parentId: page.parentId, spaceId: page.spaceId, deletedAt: page.deletedAt })
      .from(page)
      .where(eq(page.id, current))
      .limit(1);
    if (!row || row.deletedAt || row.spaceId !== spaceId)
      throw invalid("The parent page is not in this space.");
    current = row.parentId;
  }
}

/**
 * Every page in a space (not trashed), ordered by position; the client nests them by parentId.
 * `memories: false` leaves out AI memory entries (private space only).
 */
export async function pageTree(
  db: Database,
  principal: Principal,
  spaceId: string,
  options: { memories?: boolean } = {},
): Promise<PageSummary[]> {
  const access = await spaceRoleFor(db, principal, spaceId);
  if (!access || !canReadSpace(access.role, principal, access.space.kind)) throw notFound("Space");
  return db
    .select(summaryColumns)
    .from(page)
    .where(
      and(
        eq(page.spaceId, spaceId),
        isNull(page.deletedAt),
        options.memories === false ? eq(page.isMemory, false) : undefined,
      ),
    )
    .orderBy(byPosition);
}

/** A page with everything the page view needs, in two queries (page with context, then breadcrumb). */
export async function getPage(db: Database, principal: Principal, id: string) {
  const author = (column: typeof page.createdBy | typeof page.updatedBy) =>
    sql<{ id: string; name: string; image: string | null } | null>`(
      select json_build_object('id', u.id, 'name', u.name, 'image', u.image) from ${user} u where u.id = ${column}
    )`;
  const [row] = await db
    .select({
      page,
      space,
      membership: spaceMember.role,
      isFavorite: sql<boolean>`exists (select 1 from ${favorite} where ${favorite.pageId} = ${page.id} and ${favorite.userId} = ${principal.userId})`,
      createdByUser: author(page.createdBy),
      updatedByUser: author(page.updatedBy),
    })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .leftJoin(spaceMember, and(eq(spaceMember.spaceId, space.id), eq(spaceMember.userId, principal.userId)))
    .where(and(eq(page.id, id), eq(page.organizationId, principal.organizationId), isNull(page.deletedAt)))
    .limit(1);
  if (!row) throw notFound("Page");
  const role = effectiveSpaceRole(principal, row.space, row.membership ?? null);
  if (!role || !canReadSpace(role, principal, row.space.kind)) throw notFound("Page");
  const sp = row.space;
  const breadcrumb = row.page.parentId ? await ancestors(db, row.page.parentId) : [];
  return {
    ...row.page,
    space: {
      id: sp.id,
      name: sp.name,
      slug: sp.slug,
      icon: sp.icon,
      color: sp.color,
      visibility: sp.visibility,
      kind: sp.kind,
    },
    isPrivate: isPersonal(sp),
    breadcrumb,
    role,
    canEdit: canEditPages(role, principal, sp.kind),
    isFavorite: Boolean(row.isFavorite),
    createdByUser: row.createdByUser,
    updatedByUser: row.updatedByUser,
  };
}

/** Parent chain of a page, root first, in one recursive query. */
async function ancestors(db: Database, parentId: string): Promise<{ id: string; title: string }[]> {
  const result = await db.execute<{ id: string; title: string }>(sql`
    with recursive chain(id, title, parent_id, depth) as (
      select id, title, parent_id, 0 from ${page} where id = ${parentId}
      union all
      select p.id, p.title, p.parent_id, c.depth + 1 from ${page} p join chain c on p.id = c.parent_id where c.depth < 64
    )
    select id, title from chain order by depth desc`);
  return (result as unknown as { rows: { id: string; title: string }[] }).rows.map((r) => ({
    id: r.id,
    title: r.title,
  }));
}

/** Outgoing links and backlinks of a page the caller can read, each filtered to readable pages. */
export async function pageLinks(db: Database, principal: Principal, id: string): Promise<PageLinks> {
  await loadPage(db, principal, id);
  return linksOf(db, principal, id);
}

export type CreatePageInput = {
  spaceId: string;
  parentId?: string | null;
  title?: string;
  icon?: string | null;
  content?: TiptapNode;
  /** Markdown; `[[Page title]]` becomes a link to that page when the caller can read it. */
  markdown?: string;
  afterId?: string | null;
  status?: "draft" | "published";
  /** An AI memory entry; only allowed in the caller's private space. */
  isMemory?: boolean;
};

export type WrittenPage = Page & { wikiLinks: ResolvedWikiLink[] };

async function contentFromMarkdown(db: Database, principal: Principal, markdown: string, spaceId: string) {
  const resolved = await resolveWikiLinks(db, principal, markdown, { spaceId });
  return { content: markdownToTiptap(resolved.markdown), wikiLinks: resolved.links };
}

export async function createPage(
  db: Database,
  principal: Principal,
  input: CreatePageInput,
  meta?: RequestMeta,
): Promise<WrittenPage> {
  const access = await spaceRoleFor(db, principal, input.spaceId);
  if (!access?.role) throw notFound("Space");
  await assertAiMayWrite(db, principal, access.space.kind);
  assert(canEditPages(access.role, principal, access.space.kind), "You cannot create pages in this space.");
  if (input.isMemory && !isPersonal(access.space)) throw invalid("Memories live in your private space.");
  const parentId = input.parentId ?? null;
  await assertParent(db, input.spaceId, parentId);
  const title = (input.title ?? "").trim();
  const fromMarkdown =
    !input.content && input.markdown !== undefined
      ? await contentFromMarkdown(db, principal, input.markdown, input.spaceId)
      : null;
  const content = input.content ?? fromMarkdown?.content ?? emptyDoc();
  const status = input.status ?? "published";
  const via = principal.client ?? null;
  const [created] = await db
    .insert(page)
    .values({
      organizationId: principal.organizationId,
      spaceId: input.spaceId,
      parentId,
      title,
      slug: slugify(title),
      icon: input.icon ?? null,
      ...derived(content),
      position: await positionFor(db, input.spaceId, parentId, { afterId: input.afterId }),
      status,
      isMemory: Boolean(input.isMemory),
      createdVia: via,
      updatedVia: via,
      createdBy: principal.userId,
      updatedBy: principal.userId,
      publishedAt: status === "published" ? new Date() : null,
    })
    .returning();
  if (!created) throw new Error("Page insert returned no row");
  await syncPageLinks(db, created, content);
  await enqueueIndex(db, [created.id], "created");
  await auditPage(
    db,
    principal,
    access.space,
    { action: "page.create", target: { type: "page", id: created.id, label: title } },
    meta,
  );
  return { ...created, wikiLinks: fromMarkdown?.wikiLinks ?? [] };
}

export type UpdatePageInput = {
  /** The version the client edited; a mismatch means someone else saved in between. */
  version: number;
  title?: string;
  icon?: string | null;
  content?: TiptapNode;
  /** Markdown; `[[Page title]]` becomes a link to that page when the caller can read it. */
  markdown?: string;
};

export async function updatePage(
  db: Database,
  principal: Principal,
  id: string,
  input: UpdatePageInput,
  meta?: RequestMeta,
): Promise<WrittenPage> {
  const { page: current, role, space: sp } = await loadPage(db, principal, id);
  await assertCanEdit(db, principal, role, sp, "You cannot edit this page.");
  const fromMarkdown =
    !input.content && input.markdown !== undefined
      ? await contentFromMarkdown(db, principal, input.markdown, current.spaceId)
      : null;
  const updated = await writeUpdate(db, principal, current, {
    ...input,
    content: input.content ?? fromMarkdown?.content,
  });
  if (principal.via !== "session") {
    await auditPage(
      db,
      principal,
      sp,
      { action: "page.update", target: { type: "page", id, label: updated.title } },
      meta,
    );
  }
  return { ...updated, wikiLinks: fromMarkdown?.wikiLinks ?? [] };
}

async function writeUpdate(
  db: Database,
  principal: Principal,
  current: Page,
  input: { version: number; title?: string; icon?: string | null; content?: TiptapNode | undefined },
): Promise<Page> {
  if (current.version !== input.version) {
    throw conflict("This page was changed by someone else. Reload to see the latest version.", {
      currentVersion: current.version,
    });
  }
  const { content } = input;
  const title = input.title?.trim();
  const contentChanged = content !== undefined || (title !== undefined && title !== current.title);

  if (contentChanged) await maybeSnapshot(db, principal, current);

  const [updated] = await db
    .update(page)
    .set({
      ...(title !== undefined ? { title, slug: slugify(title) } : {}),
      ...(input.icon !== undefined ? { icon: input.icon } : {}),
      ...(content !== undefined ? derived(content) : {}),
      version: current.version + 1,
      updatedBy: principal.userId,
      updatedVia: principal.client ?? null,
      updatedAt: new Date(),
    })
    .where(and(eq(page.id, current.id), eq(page.version, input.version)))
    .returning();
  if (!updated) throw conflict("This page was changed by someone else. Reload to see the latest version.");
  if (content !== undefined) await syncPageLinks(db, updated, content);
  if (contentChanged) await enqueueIndex(db, [current.id], "updated");
  return updated;
}

export type EditPageInput = {
  mode: EditMode;
  markdown: string;
  /** Heading of the section for the section modes. */
  section?: string;
  title?: string;
  /** When set, the edit fails if the page changed since this version. */
  version?: number;
};

/**
 * A precise Markdown edit (append, prepend, replace, or one section by its heading). Blocks outside the
 * edited range keep their exact stored structure. Used by AI tools, which never hold the Tiptap JSON.
 */
export async function editPage(
  db: Database,
  principal: Principal,
  id: string,
  input: EditPageInput,
  meta?: RequestMeta,
): Promise<WrittenPage & { space: SpaceRow }> {
  const { page: current, role, space: sp } = await loadPage(db, principal, id);
  await assertCanEdit(db, principal, role, sp, "You cannot edit this page.");
  const resolved = await resolveWikiLinks(db, principal, input.markdown, { spaceId: current.spaceId });
  const content = applyContentEdit(current.content, {
    mode: input.mode,
    markdown: resolved.markdown,
    section: input.section,
  });
  const updated = await writeUpdate(db, principal, current, {
    version: input.version ?? current.version,
    content,
    ...(input.title !== undefined ? { title: input.title } : {}),
  });
  if (principal.via !== "session") {
    await auditPage(
      db,
      principal,
      sp,
      {
        action: "page.update",
        target: { type: "page", id, label: updated.title },
        metadata: { mode: input.mode },
      },
      meta,
    );
  }
  return { ...updated, wikiLinks: resolved.links, space: sp };
}

async function maybeSnapshot(db: Database, principal: Principal, current: Page) {
  const [last] = await db
    .select({ createdAt: pageVersion.createdAt, createdBy: pageVersion.createdBy, via: pageVersion.via })
    .from(pageVersion)
    .where(eq(pageVersion.pageId, current.id))
    .orderBy(desc(pageVersion.createdAt))
    .limit(1);
  const stale = !last || Date.now() - last.createdAt.getTime() > SNAPSHOT_INTERVAL_MS;
  const via = principal.client ?? null;
  // Someone else's latest state (another person, or an AI client acting for the same person) is always kept,
  // so overwriting it stays recoverable.
  const sameAuthor =
    last?.createdBy === principal.userId &&
    current.updatedBy === principal.userId &&
    (last?.via ?? null) === via &&
    (current.updatedVia ?? null) === via;
  if (!stale && sameAuthor) return;
  await db.insert(pageVersion).values({
    pageId: current.id,
    version: current.version,
    title: current.title,
    content: current.content,
    createdBy: current.updatedBy,
    via: current.updatedVia,
  });
}

export type MovePageInput = {
  spaceId?: string;
  parentId: string | null;
  /** Place directly after this sibling (null = first). Ignored when `beforeId` is set. */
  afterId?: string | null;
  beforeId?: string | null;
};

/**
 * Moves or reorders a page with its subtree. Moving from the private space into a shared space publishes
 * the notes: they become ordinary wiki pages (no longer memory), their private version history and comments
 * are deleted, and search re-indexes them. Shared pages can never move into a private space, since that
 * would hide team knowledge.
 */
export async function movePage(
  db: Database,
  principal: Principal,
  id: string,
  input: MovePageInput,
  meta?: RequestMeta,
) {
  const { page: current, role, space: from } = await loadPage(db, principal, id);
  await assertCanEdit(db, principal, role, from, "You cannot move this page.");
  const spaceId = input.spaceId ?? current.spaceId;
  let to = from;
  if (spaceId !== current.spaceId) {
    const target = await spaceRoleFor(db, principal, spaceId);
    if (!target?.role) throw notFound("Space");
    if (isPersonal(target.space) && !isPersonal(from)) {
      throw invalid("Shared pages cannot be moved into a private space. Copy what you need into a new note.");
    }
    assert(canEditPages(target.role, principal, target.space.kind), "You cannot move pages into that space.");
    if (target.space.kind !== from.kind) await assertAiMayWrite(db, principal, target.space.kind);
    to = target.space;
  }
  await assertParent(db, spaceId, input.parentId, id);
  const position = await positionFor(
    db,
    spaceId,
    input.parentId,
    { afterId: input.afterId, beforeId: input.beforeId },
    id,
  );
  const publishing = isPersonal(from) && !isPersonal(to);
  const [moved] = await db
    .update(page)
    .set({ spaceId, parentId: input.parentId, position, ...(publishing ? { isMemory: false } : {}) })
    .where(eq(page.id, id))
    .returning();
  if (spaceId !== current.spaceId) {
    // Descendants follow their parent into the new space.
    const ids = await descendantIds(db, [id]);
    if (ids.length) {
      await db
        .update(page)
        .set({ spaceId, ...(publishing ? { isMemory: false } : {}) })
        .where(inArray(page.id, ids));
    }
    const all = [id, ...ids];
    if (publishing) {
      await db.delete(pageVersion).where(inArray(pageVersion.pageId, all));
      await db.delete(comment).where(inArray(comment.pageId, all));
    }
    await enqueueIndex(db, all, "moved");
    await auditPage(
      db,
      principal,
      to,
      {
        action: publishing ? "page.publish_note" : "page.move",
        target: { type: "page", id, label: current.title },
        metadata: { from: publishing ? "private" : current.spaceId, to: spaceId, count: all.length },
      },
      meta,
    );
  }
  return moved;
}

export async function publishPage(db: Database, principal: Principal, id: string, meta?: RequestMeta) {
  const { page: current, role, space: sp } = await loadPage(db, principal, id);
  await assertCanEdit(db, principal, role, sp, "You cannot publish this page.");
  const [updated] = await db
    .update(page)
    .set({
      status: "published",
      publishedAt: new Date(),
      version: current.version + 1,
      updatedBy: principal.userId,
      updatedVia: principal.client ?? null,
    })
    .where(eq(page.id, id))
    .returning();
  await enqueueIndex(db, [id], "published");
  await auditPage(
    db,
    principal,
    sp,
    { action: "page.publish", target: { type: "page", id, label: current.title } },
    meta,
  );
  return updated;
}

async function descendantIds(db: Database, rootIds: string[], filter?: SQL): Promise<string[]> {
  const all: string[] = [];
  let frontier = rootIds;
  while (frontier.length) {
    const children = await db
      .select({ id: page.id })
      .from(page)
      .where(and(inArray(page.parentId, frontier), filter));
    frontier = children.map((c) => c.id);
    all.push(...frontier);
  }
  return all;
}

/** Moves the page and its subtree to the trash; they share one `deleted_at` so they restore together. */
export async function trashPage(db: Database, principal: Principal, id: string, meta?: RequestMeta) {
  const { page: current, role, space: sp } = await loadPage(db, principal, id);
  await assertCanEdit(db, principal, role, sp, "You cannot delete this page.");
  const deletedAt = new Date();
  const ids = [id, ...(await descendantIds(db, [id], isNull(page.deletedAt)))];
  await db.update(page).set({ deletedAt }).where(inArray(page.id, ids));
  await db.delete(searchJob).where(inArray(searchJob.pageId, ids));
  await auditPage(
    db,
    principal,
    sp,
    {
      action: "page.trash",
      target: { type: "page", id, label: current.title },
      metadata: { count: ids.length },
    },
    meta,
  );
  return { page: current, count: ids.length };
}

export async function restorePage(db: Database, principal: Principal, id: string, meta?: RequestMeta) {
  const { page: current, role, space: sp } = await loadPage(db, principal, id, { trashed: true });
  await assertCanEdit(db, principal, role, sp, "You cannot restore this page.");
  const ids = [id, ...(await descendantIds(db, [id], eq(page.deletedAt, current.deletedAt as Date)))];
  let parentId = current.parentId;
  if (parentId) {
    const [parent] = await db
      .select({ deletedAt: page.deletedAt })
      .from(page)
      .where(eq(page.id, parentId))
      .limit(1);
    if (!parent || parent.deletedAt) parentId = null;
  }
  const position =
    parentId === current.parentId ? current.position : await positionFor(db, current.spaceId, parentId, {});
  await db.update(page).set({ deletedAt: null }).where(inArray(page.id, ids));
  await db.update(page).set({ parentId, position }).where(eq(page.id, id));
  await enqueueIndex(db, ids, "restored");
  await auditPage(
    db,
    principal,
    sp,
    { action: "page.restore", target: { type: "page", id, label: current.title } },
    meta,
  );
}

/** Permanent deletion; only pages already in the trash. Links, chunks and files go with the page. */
export async function deletePage(db: Database, principal: Principal, id: string, meta?: RequestMeta) {
  const { page: current, role, space: sp } = await loadPage(db, principal, id, { trashed: true });
  await assertCanEdit(db, principal, role, sp, "You cannot delete this page.");
  await db.delete(page).where(eq(page.id, id));
  await auditPage(
    db,
    principal,
    sp,
    { action: "page.delete", target: { type: "page", id, label: current.title } },
    meta,
  );
}

const listingColumns = {
  ...summaryColumns,
  excerpt: page.excerpt,
  deletedAt: page.deletedAt,
  spaceName: space.name,
  spaceSlug: space.slug,
  spaceIcon: space.icon,
  spaceColor: space.color,
  isPrivate: sql<boolean>`${space.kind} = 'personal'`,
  createdVia: page.createdVia,
  updatedVia: page.updatedVia,
  updatedByName: user.name,
};

/** Pages in spaces the caller can read, in one query. */
function pageListing(db: Database, principal: Principal, where: SQL | undefined, order: SQL, limit: number) {
  return db
    .select(listingColumns)
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .leftJoin(user, eq(user.id, page.updatedBy))
    .where(and(eq(page.organizationId, principal.organizationId), readableSpaceCondition(principal), where))
    .orderBy(order)
    .limit(Math.min(limit, 100));
}

export type PageListItem = Awaited<ReturnType<typeof pageListing>>[number];

/** Recently changed pages. AI memory entries are left out: they are listed on their own. */
export function recentlyUpdated(db: Database, principal: Principal, limit = 10) {
  return pageListing(
    db,
    principal,
    and(isNull(page.deletedAt), eq(page.isMemory, false)),
    desc(page.updatedAt),
    limit,
  );
}

/**
 * Trashed pages the caller may restore or delete (editable spaces only). A trashed subtree shows once,
 * as its root: descendants share the root's `deleted_at` and restore with it.
 */
export async function listTrash(db: Database, principal: Principal, limit = 50) {
  const editable = (await listSpaces(db, principal))
    .filter((s) => canEditPages(s.role, principal, s.kind))
    .map((s) => s.id);
  if (!editable.length) return [];
  const isTrashRoot = sql`not exists (select 1 from ${page} as trash_parent where trash_parent.id = ${page.parentId} and trash_parent.deleted_at = ${page.deletedAt})`;
  return pageListing(
    db,
    principal,
    and(isNotNull(page.deletedAt), inArray(page.spaceId, editable), isTrashRoot),
    desc(page.deletedAt),
    limit,
  );
}

export async function recordView(db: Database, principal: Principal, id: string) {
  await loadPage(db, principal, id);
  await db
    .insert(recentPage)
    .values({ userId: principal.userId, pageId: id, viewedAt: new Date() })
    .onConflictDoUpdate({ target: [recentPage.userId, recentPage.pageId], set: { viewedAt: new Date() } });
}

export async function recentPages(db: Database, principal: Principal, limit = 10) {
  return db
    .select({ ...listingColumns, viewedAt: recentPage.viewedAt })
    .from(recentPage)
    .innerJoin(page, eq(page.id, recentPage.pageId))
    .innerJoin(space, eq(space.id, page.spaceId))
    .leftJoin(user, eq(user.id, page.updatedBy))
    .where(
      and(
        eq(recentPage.userId, principal.userId),
        eq(page.organizationId, principal.organizationId),
        isNull(page.deletedAt),
        readableSpaceCondition(principal),
      ),
    )
    .orderBy(desc(recentPage.viewedAt))
    .limit(Math.min(limit, 50));
}

export async function listFavorites(db: Database, principal: Principal) {
  return db
    .select(listingColumns)
    .from(favorite)
    .innerJoin(page, eq(page.id, favorite.pageId))
    .innerJoin(space, eq(space.id, page.spaceId))
    .leftJoin(user, eq(user.id, page.updatedBy))
    .where(
      and(
        eq(favorite.userId, principal.userId),
        eq(page.organizationId, principal.organizationId),
        isNull(page.deletedAt),
        readableSpaceCondition(principal),
      ),
    )
    .orderBy(desc(favorite.createdAt))
    .limit(100);
}

export async function setFavorite(db: Database, principal: Principal, id: string, on: boolean) {
  await loadPage(db, principal, id);
  if (on) {
    await db.insert(favorite).values({ userId: principal.userId, pageId: id }).onConflictDoNothing();
  } else {
    await db.delete(favorite).where(and(eq(favorite.userId, principal.userId), eq(favorite.pageId, id)));
  }
}

export type ChangeScope = "all" | "wiki" | "private" | "memory";

const changeScopeCondition = (scope: ChangeScope): SQL | undefined =>
  scope === "wiki"
    ? eq(space.kind, "standard")
    : scope === "private"
      ? eq(space.kind, "personal")
      : scope === "memory"
        ? and(eq(space.kind, "personal"), eq(page.isMemory, true))
        : undefined;

/** Pages changed since `since`, newest first, for activity feeds and AI catch-up. */
export function changedSince(
  db: Database,
  principal: Principal,
  since: Date,
  limit = 50,
  scope: ChangeScope = "all",
) {
  return pageListing(
    db,
    principal,
    and(isNull(page.deletedAt), gt(page.updatedAt, since), changeScopeCondition(scope)),
    desc(page.updatedAt),
    limit,
  );
}

export type PageVersionSummary = {
  id: string;
  version: number;
  title: string;
  createdAt: Date;
  /** The client that wrote this state ("Claude", an API key's name), null when written in the app. */
  via: string | null;
  author: { id: string; name: string; image: string | null } | null;
};

/** Saved snapshots of a page, newest first. The live page itself is not included. */
export async function listVersions(
  db: Database,
  principal: Principal,
  pageId: string,
  limit = 100,
): Promise<PageVersionSummary[]> {
  await loadPage(db, principal, pageId);
  const rows = await db
    .select({
      id: pageVersion.id,
      version: pageVersion.version,
      title: pageVersion.title,
      createdAt: pageVersion.createdAt,
      via: pageVersion.via,
      authorId: user.id,
      authorName: user.name,
      authorImage: user.image,
    })
    .from(pageVersion)
    .leftJoin(user, eq(user.id, pageVersion.createdBy))
    .where(eq(pageVersion.pageId, pageId))
    .orderBy(desc(pageVersion.createdAt))
    .limit(Math.min(limit, 200));
  return rows.map(({ authorId, authorName, authorImage, ...v }) => ({
    ...v,
    author: authorId && authorName ? { id: authorId, name: authorName, image: authorImage } : null,
  }));
}

async function loadVersion(db: Database, pageId: string, versionId: string) {
  const [row] = await db
    .select()
    .from(pageVersion)
    .where(and(eq(pageVersion.id, versionId), eq(pageVersion.pageId, pageId)))
    .limit(1);
  if (!row) throw notFound("Version");
  return row;
}

export async function getVersion(db: Database, principal: Principal, pageId: string, versionId: string) {
  await loadPage(db, principal, pageId);
  const row = await loadVersion(db, pageId, versionId);
  return {
    id: row.id,
    version: row.version,
    title: row.title,
    content: row.content,
    via: row.via,
    createdAt: row.createdAt,
  };
}

/**
 * Makes an old snapshot the live content. The current state is snapshotted first,
 * so a restore can itself be undone from the history.
 */
export async function restoreVersion(
  db: Database,
  principal: Principal,
  pageId: string,
  versionId: string,
  meta?: RequestMeta,
) {
  const { page: current, role, space: sp } = await loadPage(db, principal, pageId);
  await assertCanEdit(db, principal, role, sp, "You cannot edit this page.");
  const snapshot = await loadVersion(db, pageId, versionId);
  await db.insert(pageVersion).values({
    pageId,
    version: current.version,
    title: current.title,
    content: current.content,
    createdBy: current.updatedBy,
    via: current.updatedVia,
  });
  const [updated] = await db
    .update(page)
    .set({
      title: snapshot.title,
      slug: slugify(snapshot.title),
      ...derived(snapshot.content),
      version: current.version + 1,
      updatedBy: principal.userId,
      updatedVia: principal.client ?? null,
      updatedAt: new Date(),
    })
    .where(and(eq(page.id, pageId), eq(page.version, current.version)))
    .returning();
  if (!updated) throw conflict("This page was changed by someone else. Reload to see the latest version.");
  await syncPageLinks(db, updated, snapshot.content);
  await enqueueIndex(db, [pageId], "restored-version");
  await auditPage(
    db,
    principal,
    sp,
    {
      action: "page.restore_version",
      target: { type: "page", id: pageId, label: snapshot.title },
      metadata: { version: snapshot.version },
    },
    meta,
  );
  return updated;
}
