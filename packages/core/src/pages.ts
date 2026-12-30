import type { Database } from "@octavo/db";
import {
  changeEvent,
  comment,
  favorite,
  page,
  pageVersion,
  recentPage,
  pageRestriction,
  searchJob,
  type MemoryKind,
  type SpaceKind,
  space,
  user,
  type TiptapNode,
} from "@octavo/db/schema";
import { and, desc, eq, gt, inArray, isNotNull, isNull, ne, type SQL, sql } from "drizzle-orm";
import {
  AI_SKILL_REVIEW,
  aiHiddenError,
  aiMemoryVisibleCondition,
  asPerson,
  assert,
  assertAiMayWrite,
  blockedPagesSql,
  canEditPage,
  canEditPages,
  viewRestrictedIds,
  legacyVisibility,
  mayChangeRestrictions,
  type PageAccess,
  pageAccessFor,
  pageVisibleCondition,
  readablePageCondition,
  spaceAccessFor,
  spaceCapabilities,
} from "./access.ts";
import { appendAudit, type AuditEntry, type RequestMeta } from "./audit.ts";
import { changeTypeOf, recordChange } from "./changes.ts";
import type { ErrorReason } from "./error-reasons.ts";
import { conflict, DomainError, invalid, notFound } from "./errors.ts";
import { queueBlobDeletion, storageKeysOf } from "./files/cleanup.ts";
import { normalizeTags } from "./memory-options.ts";
import { type MemoryActivity, noteMemoryActivity } from "./notices.ts";
import { type PageLinks, linksOf, syncPageLinks } from "./links.ts";
import { emptyDoc, excerptOf, markdownToTiptap, tiptapToMarkdown } from "./markdown.ts";
import { positionBetween } from "./ordering.ts";
import { redactMemoryWrite, redactSecrets } from "./secrets.ts";
import { applyContentEdit, type EditMode } from "./page-edit.ts";
import type { Principal } from "./principal.ts";
import { isSkillPage } from "./skill-pages.ts";
import { slugify } from "./slug.ts";
import { listSpaces } from "./spaces.ts";
import { notifyNamedPeople, syncPageTasks } from "./task-index.ts";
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
  restricted: sql<boolean>`exists (select 1 from ${pageRestriction} where ${pageRestriction.pageId} = ${page.id})`,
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
  /** The page has view or edit restrictions of its own (its subpages inherit them). */
  restricted: boolean;
};

const isPersonal = (s: { kind: SpaceKind }) => s.kind === "personal";

/** Whether a write carries content an AI client wrote: its own call, or a proposal the person approved. */
const writtenByAi = (principal: Principal) => principal.via !== "session" || principal.aiDrafted === true;

/** Durable AI provenance for a write; empty for the person's own changes, which keep the earlier one. */
const aiProvenance = (principal: Principal, at = new Date()) =>
  writtenByAi(principal) ? { aiEditedVia: principal.client ?? "AI", aiEditedAt: at } : {};

/** Inbox notice for the person when an AI client changed one of their memory entries. */
async function noteAiMemoryWrite(db: Database, principal: Principal, row: Page, activity: MemoryActivity) {
  if (row.isMemory && principal.via !== "session") await noteMemoryActivity(db, principal, activity);
}

/**
 * The audit log is read by admins. Changes inside a private space are the person's own business, so they
 * are not recorded there at all (AI access to private notes is still recorded by the MCP layer, unlabelled).
 */
export async function auditPage(
  db: Database,
  principal: Principal,
  where: { id: string; kind: SpaceKind },
  entry: AuditEntry,
  meta?: RequestMeta,
  /** Every page the change affected (subpages too); default the audited page. */
  pageIds?: string[],
) {
  if (isPersonal(where)) return;
  await appendAudit(db, principal, entry, meta);
  // The same changes feed the change log for connected AI platforms (and their webhooks).
  const type = changeTypeOf(entry.action);
  // An explicitly empty list: nothing the change feed may mention.
  if (type && entry.target && (!pageIds || pageIds.length)) {
    await recordChange(db, principal, { type, space: where, pageIds: pageIds ?? [entry.target.id] });
  }
}

/**
 * A page the caller can read, with its space and their level there (see `pageAccessFor`). Invisible pages
 * are "not found"; an AI caller learns when the person could open it but AI may not.
 */
export async function loadPage(
  db: Database,
  principal: Principal,
  id: string,
  opts: { trashed?: boolean | "any"; columns?: Record<string, SQL> } = {},
) {
  const access = await pageAccessFor(db, principal, id, opts);
  if (access) return access;
  if (principal.via !== "session") {
    const asThem = await pageAccessFor(db, asPerson(principal), id, { trashed: opts.trashed });
    if (asThem?.space.kind === "standard") throw aiHiddenError(asThem.space);
  }
  throw notFound("page");
}

/** Edit rights on a loaded page (space level, scopes, edit restrictions), including the AI switches. */
export async function assertCanEdit(
  db: Database,
  principal: Principal,
  access: PageAccess,
  reason: ErrorReason,
  message: string,
) {
  // The AI switches first: their message says what to turn on, which is more useful than "cannot edit".
  await assertAiMayWrite(db, principal, access.space);
  if (principal.via !== "session" && !isPersonal(access.space) && (await isSkillPage(db, access.page.id))) {
    throw new DomainError("FORBIDDEN", AI_SKILL_REVIEW, { reason: "reviewRequired" }, "ai.review_required");
  }
  assert(canEditPage(access, principal), reason, message);
}

/**
 * Trashing or deleting a page takes its subpages along, so the caller must be able to see and edit all of
 * them: a restricted subpage is never removed by someone it is hidden from, and an AI caller never takes
 * along memory entries that do not exist for it (hidden, expired, memory off). Refusing, rather than leaving
 * those behind, changes nothing the person did not ask for; the message is the one for restricted subpages.
 */
async function assertSubtreeEditable(
  db: Database,
  principal: Principal,
  ids: string[],
  reason: ErrorReason,
  message: string,
  { restrictions = true }: { restrictions?: boolean } = {},
) {
  if (!ids.length) return;
  const restricted =
    restrictions && principal.role !== "owner"
      ? sql`(${page.id} in ${blockedPagesSql(principal, "view")} or ${page.id} in ${blockedPagesSql(principal, "edit")})`
      : undefined;
  const aiVisible = aiMemoryVisibleCondition(principal);
  const blockedWhere = [restricted, aiVisible ? sql`not (${aiVisible})` : undefined].filter(
    (c): c is SQL => c !== undefined,
  );
  if (!blockedWhere.length) return;
  const [blocked] = await db
    .select({ id: page.id })
    .from(page)
    .where(and(inArray(page.id, ids), sql`(${sql.join(blockedWhere, sql` or `)})`))
    .limit(1);
  assert(!blocked, reason, message);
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
    if (index < 0) throw invalid("page.position_not_sibling", "The page to place before is not a sibling.");
  } else if (placement.afterId !== undefined) {
    index = placement.afterId === null ? 0 : list.findIndex((s) => s.id === placement.afterId) + 1;
    if (index === 0 && placement.afterId !== null)
      throw invalid("page.position_not_sibling", "The page to place after is not a sibling.");
  }
  return positionBetween(list[index - 1]?.position ?? null, list[index]?.position ?? null);
}

async function assertParent(
  db: Database,
  principal: Principal,
  spaceId: string,
  parentId: string | null,
  movingId?: string,
) {
  if (parentId) {
    // The parent must be visible and editable: its restrictions become the new page's.
    const parent = await pageAccessFor(db, principal, parentId);
    if (!parent || parent.page.spaceId !== spaceId)
      throw invalid("page.parent_elsewhere", "The parent page is not in this space.");
    assert(!parent.editBlocked, "page.child_not_allowed", "You cannot add pages below this page.");
  }
  let current = parentId;
  while (current) {
    if (current === movingId) throw invalid("page.move_into_itself", "A page cannot be moved inside itself.");
    const [row] = await db
      .select({ parentId: page.parentId, spaceId: page.spaceId, deletedAt: page.deletedAt })
      .from(page)
      .where(eq(page.id, current))
      .limit(1);
    if (!row || row.deletedAt || row.spaceId !== spaceId)
      throw invalid("page.parent_elsewhere", "The parent page is not in this space.");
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
  const access = await spaceAccessFor(db, principal, spaceId);
  if (!access?.level) {
    if (access?.space.kind === "standard" && principal.via !== "session") {
      const asThem = await spaceAccessFor(db, asPerson(principal), spaceId);
      if (asThem?.level) throw aiHiddenError(asThem.space);
    }
    throw notFound("space");
  }
  return db
    .select(summaryColumns)
    .from(page)
    .where(
      and(
        eq(page.spaceId, spaceId),
        isNull(page.deletedAt),
        options.memories === false ? eq(page.isMemory, false) : undefined,
        pageVisibleCondition(principal),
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
  const access = await loadPage(db, principal, id, {
    columns: {
      isFavorite: sql<boolean>`exists (select 1 from ${favorite} where ${favorite.pageId} = ${page.id} and ${favorite.userId} = ${principal.userId})`,
      createdByUser: author(page.createdBy),
      updatedByUser: author(page.updatedBy),
      restrictedHere: summaryColumns.restricted,
      editRestrictedHere: sql<boolean>`exists (select 1 from ${pageRestriction} where ${pageRestriction.pageId} = ${page.id} and ${pageRestriction.kind} = 'edit')`,
    },
  });
  const { page: row, space: sp, level, extra } = access;
  const chain = row.parentId ? await ancestors(db, principal, row.parentId) : [];
  const caps = spaceCapabilities(level, principal, sp.kind);
  return {
    ...row,
    space: {
      id: sp.id,
      name: sp.name,
      slug: sp.slug,
      icon: sp.icon,
      color: sp.color,
      visibility: legacyVisibility(sp.defaultAccess),
      defaultAccess: sp.defaultAccess,
      aiAccess: sp.aiAccess,
      kind: sp.kind,
    },
    isPrivate: isPersonal(sp),
    breadcrumb: chain.map(({ restricted: _r, editRestricted: _e, ...b }) => b),
    ...caps,
    canEdit: canEditPage(access, principal),
    /** Whether the caller may change the page's restrictions (see `setPageRestrictions`). */
    canRestrict: mayChangeRestrictions(
      access,
      principal,
      Boolean(extra.editRestrictedHere) || chain.some((b) => b.editRestricted),
    ),
    /** View or edit restrictions on this page or one above it. */
    restricted: Boolean(extra.restrictedHere) || chain.some((b) => b.restricted),
    isFavorite: Boolean(extra.isFavorite),
    createdByUser: extra.createdByUser as { id: string; name: string; image: string | null } | null,
    updatedByUser: extra.updatedByUser as { id: string; name: string; image: string | null } | null,
  };
}

type Crumb = { id: string; title: string; hidden: boolean; restricted: boolean; editRestricted: boolean };

/**
 * Parent chain of a page, root first, in one recursive query. A parent the caller may not see (which the
 * inherited restrictions rule out, but the breadcrumb never relies on that) keeps its id but not its title.
 * For AI callers that includes memory entries that do not exist for them and parents in the trash.
 */
async function ancestors(db: Database, principal: Principal, parentId: string): Promise<Crumb[]> {
  const restricted =
    principal.role === "owner" ? undefined : sql`chain.id in ${blockedPagesSql(principal, "view")}`;
  const aiVisible = aiMemoryVisibleCondition(principal);
  const column = (name: string) => sql`${page}.${sql.identifier(name)}`;
  const aiGone = aiVisible
    ? sql`not exists (select 1 from ${page} where ${column("id")} = chain.id and ${column("deleted_at")} is null and ${aiVisible})`
    : undefined;
  const hiddenParts = [restricted, aiGone].filter((c): c is SQL => c !== undefined);
  const hidden = hiddenParts.length ? sql`(${sql.join(hiddenParts, sql` or `)})` : sql`false`;
  const result = await db.execute<Crumb>(sql`
    with recursive chain(id, title, parent_id, depth) as (
      select id, title, parent_id, 0 from ${page} where id = ${parentId}
      union all
      select p.id, p.title, p.parent_id, c.depth + 1 from ${page} p join chain c on p.id = c.parent_id where c.depth < 64
    )
    select chain.id, chain.title, ${hidden} as hidden,
      exists (select 1 from ${pageRestriction} r where r.page_id = chain.id) as restricted,
      exists (select 1 from ${pageRestriction} r where r.page_id = chain.id and r.kind = 'edit') as "editRestricted"
    from chain order by depth desc`);
  return (result as unknown as { rows: Crumb[] }).rows.map((r) => ({
    id: r.id,
    title: r.hidden ? "" : r.title,
    hidden: Boolean(r.hidden),
    restricted: Boolean(r.restricted),
    editRestricted: Boolean(r.editRestricted),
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
  /** Memory entries only. */
  memoryKind?: MemoryKind | null;
  /** Memory entries only; normalised (see `normalizeTags`). */
  memoryTags?: string[];
  /** Memory entries only. */
  expiresAt?: Date | null;
};

export type WrittenPage = Page & {
  wikiLinks: ResolvedWikiLink[];
  /** Secrets removed from an AI client's write to a memory entry (see `redactAiMemoryWrite`). */
  redacted?: number;
};

async function contentFromMarkdown(db: Database, principal: Principal, markdown: string, spaceId: string) {
  const resolved = await resolveWikiLinks(db, principal, markdown, { spaceId });
  return { content: markdownToTiptap(resolved.markdown), wikiLinks: resolved.links };
}

export type CreatePageOptions = {
  /** Copies: people named in the content are not notified again. */
  silent?: boolean;
  /** A known id, so copied pages can link to each other. */
  id?: string | undefined;
  /** Restrictions that apply from the first moment, before anything announces the page. */
  restrictions?: Omit<typeof pageRestriction.$inferInsert, "pageId">[] | undefined;
  /** Metadata for the audit entry, or false when the caller writes one entry for several pages. */
  audit?: Record<string, unknown> | false;
};

export async function createPage(
  db: Database,
  principal: Principal,
  input: CreatePageInput,
  meta?: RequestMeta,
  options: CreatePageOptions = {},
): Promise<WrittenPage> {
  const access = await spaceAccessFor(db, principal, input.spaceId);
  if (!access?.level) {
    if (access?.space.kind === "standard" && principal.via !== "session") {
      const asThem = await spaceAccessFor(db, asPerson(principal), input.spaceId);
      if (asThem?.level) throw aiHiddenError(asThem.space);
    }
    throw notFound("space");
  }
  await assertAiMayWrite(db, principal, access.space);
  assert(
    canEditPages(access.level, principal, access.space.kind),
    "page.create_not_allowed",
    "You cannot create pages in this space.",
  );
  if (input.isMemory && !isPersonal(access.space))
    throw invalid("memory.private_space_only", "Memories live in your private space.");
  const parentId = input.parentId ?? null;
  await assertParent(db, principal, input.spaceId, parentId);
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
      ...(options.id ? { id: options.id } : {}),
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
      memoryKind: input.isMemory ? (input.memoryKind ?? null) : null,
      memoryTags: input.isMemory ? normalizeTags(input.memoryTags) : [],
      expiresAt: input.isMemory ? (input.expiresAt ?? null) : null,
      createdVia: via,
      updatedVia: via,
      ...aiProvenance(principal),
      createdBy: principal.userId,
      updatedBy: principal.userId,
      publishedAt: status === "published" ? new Date() : null,
    })
    .returning();
  if (!created) throw new Error("Page insert returned no row");
  if (options.restrictions?.length) {
    await db.insert(pageRestriction).values(options.restrictions.map((r) => ({ ...r, pageId: created.id })));
  }
  await syncPageLinks(db, created, content);
  await syncPageTasks(db, created, content);
  if (!options.silent) await notifyNamedPeople(db, principal, created, null, content);
  await enqueueIndex(db, [created.id], "created");
  await noteAiMemoryWrite(db, principal, created, "created");
  if (options.audit !== false) {
    await auditPage(
      db,
      principal,
      access.space,
      {
        action: "page.create",
        target: { type: "page", id: created.id, label: title },
        ...(options.audit ? { metadata: options.audit } : {}),
      },
      meta,
    );
  }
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
  const access = await loadPage(db, principal, id);
  const { page: current, space: sp } = access;
  await assertCanEdit(db, principal, access, "page.edit_not_allowed", "You cannot edit this page.");
  const clean = redactAiMemoryWrite(principal, current, input);
  const fromMarkdown =
    !clean.content && clean.markdown !== undefined
      ? await contentFromMarkdown(db, principal, clean.markdown, current.spaceId)
      : null;
  const updated = await writeUpdate(db, principal, current, {
    version: input.version,
    ...(clean.title !== undefined ? { title: clean.title } : {}),
    ...(input.icon !== undefined ? { icon: input.icon } : {}),
    content: clean.content ?? fromMarkdown?.content,
  });
  await noteAiMemoryWrite(db, principal, current, "updated");
  if (principal.via !== "session") {
    await auditPage(
      db,
      principal,
      sp,
      { action: "page.update", target: { type: "page", id, label: updated.title } },
      meta,
    );
  }
  return { ...updated, wikiLinks: fromMarkdown?.wikiLinks ?? [], redacted: clean.redacted };
}

/**
 * What an AI client writes into a memory entry is redacted as `remember` does, so secrets never reach the
 * database, the search index or the version history. Other pages, and the person in the app, are left alone.
 */
function redactAiMemoryWrite(
  principal: Principal,
  current: Page,
  input: { title?: string | undefined; markdown?: string | undefined; content?: TiptapNode | undefined },
) {
  if (principal.via === "session" || !current.isMemory) return { ...input, redacted: 0 };
  const { title, markdown, count } = redactMemoryWrite({ title: input.title, markdown: input.markdown });
  const doc = input.content ? redactDoc(input.content) : null;
  return { title, markdown, content: doc?.node, redacted: count + (doc?.count ?? 0) };
}

/** Redacts the text and link targets of a Tiptap document. */
function redactDoc(doc: TiptapNode): { node: TiptapNode; count: number } {
  let count = 0;
  const redact = (value: string) => {
    const result = redactSecrets(value);
    count += result.count;
    return result.text;
  };
  const visit = (node: TiptapNode): TiptapNode => ({
    ...node,
    ...(node.text !== undefined ? { text: redact(node.text) } : {}),
    ...(node.marks
      ? {
          marks: node.marks.map((mark) =>
            typeof mark.attrs?.href === "string"
              ? { ...mark, attrs: { ...mark.attrs, href: redact(mark.attrs.href) } }
              : mark,
          ),
        }
      : {}),
    ...(node.content ? { content: node.content.map(visit) } : {}),
  });
  return { node: visit(doc), count };
}

/** The one way page content changes. Callers check the rights first. */
export async function writeUpdate(
  db: Database,
  principal: Principal,
  current: Page,
  input: {
    version: number;
    title?: string;
    icon?: string | null;
    content?: TiptapNode | undefined;
    /** A tick on a checklist item: no version of its own for every tick, and nobody wrote new text. */
    tick?: boolean;
  },
): Promise<Page> {
  if (current.version !== input.version) {
    throw conflict(
      "page.changed_elsewhere",
      "This page was changed by someone else. Reload to see the latest version.",
      {
        currentVersion: current.version,
      },
    );
  }
  const { content } = input;
  const title = input.title?.trim();
  const contentChanged = content !== undefined || (title !== undefined && title !== current.title);

  if (contentChanged) await maybeSnapshot(db, principal, current, input.tick);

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
      ...(contentChanged && !input.tick ? aiProvenance(principal) : {}),
    })
    .where(and(eq(page.id, current.id), eq(page.version, input.version)))
    .returning();
  if (!updated)
    throw conflict(
      "page.changed_elsewhere",
      "This page was changed by someone else. Reload to see the latest version.",
    );
  if (content !== undefined) {
    await syncPageLinks(db, updated, content);
    await syncPageTasks(db, updated, content);
    if (!input.tick) await notifyNamedPeople(db, principal, updated, current.content, content);
  }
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
  const access = await loadPage(db, principal, id);
  const { page: current, space: sp } = access;
  await assertCanEdit(db, principal, access, "page.edit_not_allowed", "You cannot edit this page.");
  const clean = redactAiMemoryWrite(principal, current, { title: input.title, markdown: input.markdown });
  const resolved = await resolveWikiLinks(db, principal, clean.markdown ?? input.markdown, {
    spaceId: current.spaceId,
  });
  const content = applyContentEdit(current.content, {
    mode: input.mode,
    markdown: resolved.markdown,
    section: input.section,
  });
  const updated = await writeUpdate(db, principal, current, {
    version: input.version ?? current.version,
    content,
    ...(clean.title !== undefined ? { title: clean.title } : {}),
  });
  await noteAiMemoryWrite(db, principal, current, "updated");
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
  return { ...updated, wikiLinks: resolved.links, redacted: clean.redacted, space: sp };
}

async function maybeSnapshot(db: Database, principal: Principal, current: Page, tick = false) {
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
  if (!stale && (sameAuthor || tick)) return;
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
  const access = await loadPage(db, principal, id);
  const { page: current, space: from } = access;
  await assertCanEdit(db, principal, access, "page.move_not_allowed", "You cannot move this page.");
  if (principal.via !== "session") {
    // Subpages move along (and lose their memory flags when published): none may be hidden from the AI.
    const subtree = [id, ...(await descendantIds(db, [id]))];
    await assertSubtreeEditable(db, principal, subtree, "page.subtree_locked_move", SUBTREE_LOCKED_MOVE, {
      restrictions: false,
    });
  }
  const spaceId = input.spaceId ?? current.spaceId;
  let to = from;
  if (spaceId !== current.spaceId) {
    const target = await spaceAccessFor(db, principal, spaceId);
    if (!target?.level) throw notFound("space");
    if (isPersonal(target.space) && !isPersonal(from)) {
      throw invalid(
        "page.shared_into_private",
        "Shared pages cannot be moved into a private space. Copy what you need into a new note.",
      );
    }
    assert(
      canEditPages(target.level, principal, target.space.kind),
      "page.move_target_not_allowed",
      "You cannot move pages into that space.",
    );
    await assertAiMayWrite(db, principal, target.space);
    to = target.space;
  }
  // Its own restrictions move with the page; those of the new parents apply from now on.
  await assertParent(db, principal, spaceId, input.parentId, id);
  const position = await positionFor(
    db,
    spaceId,
    input.parentId,
    { afterId: input.afterId, beforeId: input.beforeId },
    id,
  );
  const publishing = isPersonal(from) && !isPersonal(to);
  // Published notes are ordinary pages: no memory flag, kind or AI read counts.
  const notMemory = {
    isMemory: false,
    memoryKind: null,
    memoryReadAt: null,
    memoryReadCount: 0,
    memoryPinned: false,
    hiddenFromAi: false,
    memoryTags: [],
    expiresAt: null,
  };
  const [moved] = await db
    .update(page)
    .set({ spaceId, parentId: input.parentId, position, ...(publishing ? notMemory : {}) })
    .where(eq(page.id, id))
    .returning();
  if (spaceId !== current.spaceId) {
    // Descendants follow their parent into the new space.
    const ids = await descendantIds(db, [id]);
    if (ids.length) {
      await db
        .update(page)
        .set({ spaceId, ...(publishing ? notMemory : {}) })
        .where(inArray(page.id, ids));
    }
    const all = [id, ...ids];
    if (publishing) {
      await db.delete(pageVersion).where(inArray(pageVersion.pageId, all));
      await db.delete(comment).where(inArray(comment.pageId, all));
      // People named in the notes could not read them until now.
      const published = await db.select().from(page).where(inArray(page.id, all));
      for (const note of published) await notifyNamedPeople(db, principal, note, null, note.content);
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
      all,
    );
    // Readers of the old space learn that the pages left it.
    if (!publishing) await recordChange(db, principal, { type: "page.moved", space: from, pageIds: all });
  }
  return moved;
}

export async function publishPage(db: Database, principal: Principal, id: string, meta?: RequestMeta) {
  const access = await loadPage(db, principal, id);
  const { page: current, space: sp } = access;
  await assertCanEdit(db, principal, access, "page.publish_not_allowed", "You cannot publish this page.");
  const [updated] = await db
    .update(page)
    .set({
      status: "published",
      publishedAt: new Date(),
      version: current.version + 1,
      updatedBy: principal.userId,
      updatedVia: principal.client ?? null,
      ...aiProvenance(principal),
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

const SUBTREE_LOCKED =
  "Some subpages of this page are restricted, so you cannot delete it. Ask someone who can edit them, or move them first.";
const SUBTREE_LOCKED_MOVE =
  "Some subpages of this page are restricted, so you cannot move it. Ask someone who can edit them, or move them first.";

/** Moves the page and its subtree to the trash; they share one `deleted_at` so they restore together. */
export async function trashPage(db: Database, principal: Principal, id: string, meta?: RequestMeta) {
  const access = await loadPage(db, principal, id);
  const { page: current, space: sp } = access;
  await assertCanEdit(db, principal, access, "page.delete_not_allowed", "You cannot delete this page.");
  const deletedAt = new Date();
  const ids = [id, ...(await descendantIds(db, [id], isNull(page.deletedAt)))];
  await assertSubtreeEditable(db, principal, ids, "page.subtree_locked_delete", SUBTREE_LOCKED);
  await db.update(page).set({ deletedAt }).where(inArray(page.id, ids));
  await db.delete(searchJob).where(inArray(searchJob.pageId, ids));
  await noteAiMemoryWrite(db, principal, current, "forgotten");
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
    ids,
  );
  return { page: current, count: ids.length };
}

export async function restorePage(db: Database, principal: Principal, id: string, meta?: RequestMeta) {
  const access = await loadPage(db, principal, id, { trashed: true });
  const { page: current, space: sp } = access;
  await assertCanEdit(db, principal, access, "page.restore_not_allowed", "You cannot restore this page.");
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
  // A memory entry that expired would only be hidden and trashed again: restoring it keeps it.
  const expired = current.isMemory && current.expiresAt && current.expiresAt.getTime() <= Date.now();
  await db
    .update(page)
    .set({ parentId, position, ...(expired ? { expiresAt: null } : {}) })
    .where(eq(page.id, id));
  await enqueueIndex(db, ids, "restored");
  await auditPage(
    db,
    principal,
    sp,
    { action: "page.restore", target: { type: "page", id, label: current.title } },
    meta,
    ids,
  );
}

/** Permanent deletion; only pages already in the trash. Links, chunks and files go with the page. */
export async function deletePage(db: Database, principal: Principal, id: string, meta?: RequestMeta) {
  const access = await loadPage(db, principal, id, { trashed: true });
  const { page: current, space: sp } = access;
  await assertCanEdit(db, principal, access, "page.delete_not_allowed", "You cannot delete this page.");
  // Subpages go with it (foreign key cascade); report them too.
  const ids = [id, ...(await descendantIds(db, [id]))];
  await assertSubtreeEditable(db, principal, ids, "page.subtree_locked_delete", SUBTREE_LOCKED);
  // The feed hides restricted pages by looking up their restrictions, which go with the rows. So their
  // events go too, and the deletion is not announced for them: nobody learns these ids afterwards.
  const restricted = await viewRestrictedIds(db, principal.organizationId, ids);
  // File rows go with the pages; the stored bytes are removed by a job afterwards.
  const blobs = await storageKeysOf(db, ids);
  await db.transaction(async (tx) => {
    if (restricted.size) {
      await tx
        .delete(changeEvent)
        .where(
          and(
            eq(changeEvent.organizationId, principal.organizationId),
            inArray(changeEvent.pageId, [...restricted]),
          ),
        );
    }
    await tx.delete(page).where(eq(page.id, id));
  });
  if (blobs.length) await queueBlobDeletion(db, principal.organizationId, blobs);
  await auditPage(
    db,
    principal,
    sp,
    { action: "page.delete", target: { type: "page", id, label: current.title } },
    meta,
    ids.filter((pageId) => !restricted.has(pageId)),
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
  aiEditedVia: page.aiEditedVia,
  updatedByName: user.name,
};

/** Pages in spaces the caller can read, in one query. */
function pageListing(db: Database, principal: Principal, where: SQL | undefined, order: SQL, limit: number) {
  return db
    .select(listingColumns)
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .leftJoin(user, eq(user.id, page.updatedBy))
    .where(and(readablePageCondition(principal), where))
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
    .filter((s) => canEditPages(s.access, principal, s.kind))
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
      and(eq(recentPage.userId, principal.userId), isNull(page.deletedAt), readablePageCondition(principal)),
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
      and(eq(favorite.userId, principal.userId), isNull(page.deletedAt), readablePageCondition(principal)),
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
  if (!row) throw notFound("version");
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
  const access = await loadPage(db, principal, pageId);
  const { page: current, space: sp } = access;
  await assertCanEdit(db, principal, access, "page.edit_not_allowed", "You cannot edit this page.");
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
      ...aiProvenance(principal),
    })
    .where(and(eq(page.id, pageId), eq(page.version, current.version)))
    .returning();
  if (!updated)
    throw conflict(
      "page.changed_elsewhere",
      "This page was changed by someone else. Reload to see the latest version.",
    );
  await syncPageLinks(db, updated, snapshot.content);
  await syncPageTasks(db, updated, snapshot.content);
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
