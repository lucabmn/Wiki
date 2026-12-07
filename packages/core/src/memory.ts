import type { Database } from "@octavo/db";
import { type AiMemoryDefault, memberSettings, page, pageLink, space } from "@octavo/db/schema";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, lte, ne, or, type SQL, sql } from "drizzle-orm";
import {
  aiMemoryVisibleCondition,
  aiWriteDenial,
  assert,
  assertAiMayWrite,
  memoryExpiredSql,
  readablePageCondition,
} from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { enqueue } from "./jobs/queue.ts";
import { invalid, notFound } from "./errors.ts";
import {
  MEMORY_INDEX_LIMIT,
  MEMORY_INDEX_TAGS,
  type MemoryIndexFilters,
  type MemoryOffReason,
  memoryOffText,
  renderMemoryIndex,
} from "./memory-index.ts";
import { MEMORY_KINDS, type MemoryKind } from "./memory-kinds.ts";
import {
  HANDOFF_DEFAULT_DAYS,
  HANDOFF_RECENT_DAYS,
  MAX_EXPIRES_IN_DAYS,
  MAX_MEMORY_TAGS,
  MEMORY_RETENTION_JOB,
  MEMORY_RETENTION_MONTHS,
  normalizeTags,
} from "./memory-options.ts";
import { createPage, editPage, trashPage, type WrittenPage } from "./pages.ts";
import {
  forgetWorkspacePolicy,
  type PersonalMemoryChoice,
  type Principal,
  workspacePolicy,
} from "./principal.ts";
import { queryTerms } from "./search/terms.ts";
import { redactMemoryWrite } from "./secrets.ts";
import { ensurePersonalSpace } from "./spaces.ts";
import { titleKey } from "./wikilinks.ts";

export type { MemoryKind };

/** A page a memory entry links to with `[[…]]`, when the caller can read it. */
export type MemoryLink = { id: string; title: string; isPrivate: boolean; isMemory: boolean };

/** Links listed per entry; `linkCount` has the full number. */
export const MAX_MEMORY_LINKS = 5;

export type MemorySummary = {
  id: string;
  title: string;
  /** What the entry is about; null for untyped entries. */
  kind: MemoryKind | null;
  /** First line of the content, for an index the AI can scan. */
  firstLine: string;
  excerpt: string;
  /** Approximate model tokens of the content (characters / 4): what reading it in full costs. */
  tokens: number;
  createdAt: Date;
  updatedAt: Date;
  /** The client that created / last changed it, e.g. "Claude"; null when written in the app. */
  createdVia: string | null;
  updatedVia: string | null;
  /** The last AI client that wrote it and when; kept when the person edits it later. */
  aiEditedVia: string | null;
  aiEditedAt: Date | null;
  /** When an AI client last read the entry in full (fetch), and how often; index listings do not count. */
  lastReadAt: Date | null;
  readCount: number;
  /** Shown first (and marked) in the AI's index. */
  pinned: boolean;
  /** The person sees it; AI clients do not. */
  hiddenFromAi: boolean;
  tags: string[];
  /** Set by the AI (or the person): hidden from AI from then on and moved to the trash. */
  expiresAt: Date | null;
  /** Past `expiresAt` or the retention period: AI clients no longer see it; the trash follows. */
  expired: boolean;
  /** Readable pages the entry links to (at most `MAX_MEMORY_LINKS`), by title. */
  links: MemoryLink[];
  linkCount: number;
};

/** Inline Markdown reduced to the words a person reads: link text, no emphasis marks or tags. */
const plainInline = (line: string) =>
  line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|__|~~|==|`)/g, "")
    .replace(/(^|\s)[*_](\S[^*_]*)[*_](?=\s|[.,;:!?]|$)/g, "$1$2")
    .replace(/\\([\\`*_{}[\]()#+\-.!|~<>])/g, "$1");

export const firstLineOf = (markdown: string) =>
  (
    markdown
      .split("\n")
      .map((l) =>
        plainInline(
          l.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ x]\]\s+)?|\d+[.)]\s+|>\s*(?:\[![A-Z]+\]\s*)?)/i, ""),
        ).trim(),
      )
      .find(Boolean) ?? ""
  ).slice(0, 160);

/** Only the start of the content is loaded: enough for the first line, never the whole entry. */
const HEAD_CHARS = 2000;

const memoryColumns = (principal: Principal) => ({
  id: page.id,
  title: page.title,
  kind: page.memoryKind,
  head: sql<string>`substr(${page.contentMarkdown}, 1, ${HEAD_CHARS})`,
  tokens: sql<number>`ceil(char_length(${page.contentMarkdown}) / 4.0)::int`.mapWith(Number),
  excerpt: page.excerpt,
  createdAt: page.createdAt,
  updatedAt: page.updatedAt,
  createdVia: page.createdVia,
  updatedVia: page.updatedVia,
  aiEditedVia: page.aiEditedVia,
  aiEditedAt: page.aiEditedAt,
  lastReadAt: page.memoryReadAt,
  readCount: page.memoryReadCount,
  pinned: page.memoryPinned,
  hiddenFromAi: page.hiddenFromAi,
  tags: page.memoryTags,
  expiresAt: page.expiresAt,
  expired: memoryExpiredSql(principal).mapWith(Boolean),
});

type MemoryRow = Omit<MemorySummary, "firstLine" | "links" | "linkCount"> & { head: string };

/**
 * The summary columns of entries already picked (and access-checked) by id, in the order given. Listing
 * queries select ids first, so the content-derived columns are only computed for the rows shown.
 */
async function memoryRows(db: Database, principal: Principal, ids: string[]): Promise<MemoryRow[]> {
  if (!ids.length) return [];
  const rows = await db.select(memoryColumns(principal)).from(page).where(inArray(page.id, ids));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** Adds first lines and links (one query for all rows). */
async function summarize(db: Database, principal: Principal, rows: MemoryRow[]): Promise<MemorySummary[]> {
  const links = await linksOfMemories(
    db,
    principal,
    rows.map((r) => r.id),
  );
  return rows.map(({ head, ...row }) => ({
    ...row,
    firstLine: firstLineOf(head),
    links: links.get(row.id)?.links ?? [],
    linkCount: links.get(row.id)?.total ?? 0,
  }));
}

/** Outgoing links of several entries, filtered to readable live pages, capped per entry in SQL. */
async function linksOfMemories(db: Database, principal: Principal, ids: string[]) {
  const result = new Map<string, { links: MemoryLink[]; total: number }>();
  if (!ids.length) return result;
  const ranked = db
    .select({
      sourceId: sql<string>`${pageLink.sourcePageId}`.as("source_id"),
      id: sql<string>`${page.id}`.as("target_id"),
      title: sql<string>`${page.title}`.as("target_title"),
      isPrivate: sql<boolean>`${space.kind} = 'personal'`.as("target_private"),
      isMemory: sql<boolean>`${page.isMemory}`.as("target_memory"),
      rank: sql<number>`row_number() over (partition by ${pageLink.sourcePageId} order by lower(${page.title}), ${page.id})`.as(
        "link_rank",
      ),
      total: sql<number>`count(*) over (partition by ${pageLink.sourcePageId})`.as("link_total"),
    })
    .from(pageLink)
    .innerJoin(page, eq(page.id, pageLink.targetPageId))
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(
      and(
        inArray(pageLink.sourcePageId, ids),
        eq(pageLink.organizationId, principal.organizationId),
        isNull(page.deletedAt),
        readablePageCondition(principal),
      ),
    )
    .as("ranked");
  const rows = await db
    .select()
    .from(ranked)
    .where(lte(ranked.rank, MAX_MEMORY_LINKS))
    .orderBy(ranked.sourceId, ranked.rank);
  for (const row of rows) {
    const entry = result.get(row.sourceId) ?? { links: [], total: Number(row.total) };
    entry.links.push({
      id: row.id,
      title: row.title,
      isPrivate: Boolean(row.isPrivate),
      isMemory: Boolean(row.isMemory),
    });
    result.set(row.sourceId, entry);
  }
  return result;
}

/**
 * Live memory entries of the caller (their own private space only). Needs `space` joined. For AI callers,
 * entries hidden from AI or past their time do not exist.
 */
export const myMemories = (principal: Principal): SQL =>
  and(
    eq(page.organizationId, principal.organizationId),
    eq(page.isMemory, true),
    isNull(page.deletedAt),
    eq(space.kind, "personal"),
    eq(space.ownerId, principal.userId),
    aiMemoryVisibleCondition(principal),
  ) as SQL;

/** The same as `myMemories` for statements without a join (updates). */
const myMemoriesOnly = (db: Database, principal: Principal): SQL =>
  and(
    eq(page.organizationId, principal.organizationId),
    eq(page.isMemory, true),
    isNull(page.deletedAt),
    aiMemoryVisibleCondition(principal),
    inArray(
      page.spaceId,
      db
        .select({ id: space.id })
        .from(space)
        .where(
          and(
            eq(space.organizationId, principal.organizationId),
            eq(space.kind, "personal"),
            eq(space.ownerId, principal.userId),
          ),
        ),
    ),
  ) as SQL;

/** Keeps `updatedAt` as it is in an update (the column bumps itself otherwise). */
const keepUpdatedAt = { updatedAt: sql`${page.updatedAt}` };

export type MemorySort = "updated" | "created" | "title";

/** A kind, or `untyped` for entries without one. */
export type MemoryKindFilter = MemoryKind | "untyped";

export type MemoryFilters = {
  /** Filters by words in the title or content. */
  q?: string | undefined;
  /** Only memories last written by this client, e.g. "Claude". */
  via?: string | undefined;
  /** Last updated at or after / before this time. */
  since?: Date | undefined;
  until?: Date | undefined;
  /** Only entries with this tag (normalised like stored tags). */
  tag?: string | undefined;
  /** Only pinned (true) or unpinned (false) entries. */
  pinned?: boolean | undefined;
  /** Only entries hidden from AI (true) or visible to it (false). */
  hidden?: boolean | undefined;
};

export type ListMemoriesInput = MemoryFilters & {
  kind?: MemoryKindFilter | undefined;
  sort?: MemorySort;
  /** Pinned entries first, then the sort (the AI's index). */
  pinnedFirst?: boolean;
  limit?: number;
  /** Rows after this many (simple paging; lists are short). */
  offset?: number;
};

const kindCondition = (kind: MemoryKindFilter | undefined) =>
  kind === "untyped" ? isNull(page.memoryKind) : kind ? eq(page.memoryKind, kind) : undefined;

function filterConditions(principal: Principal, input: MemoryFilters) {
  if (!principal.scopes.includes("notes")) throw notFound("private_space");
  const words = (input.q ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 8);
  const tag = input.tag === undefined ? undefined : (normalizeTags([input.tag])[0] ?? "");
  return [
    myMemories(principal),
    ...words.map((w) => or(ilike(page.title, like(w)), ilike(page.contentMarkdown, like(w)))),
    input.via ? eq(page.updatedVia, input.via) : undefined,
    input.since ? gte(page.updatedAt, input.since) : undefined,
    input.until ? lt(page.updatedAt, input.until) : undefined,
    tag === undefined ? undefined : sql`${tag} = any(${page.memoryTags})`,
    input.pinned === undefined ? undefined : eq(page.memoryPinned, input.pinned),
    input.hidden === undefined ? undefined : eq(page.hiddenFromAi, input.hidden),
  ];
}

const like = (w: string) => `%${w.replace(/[\\%_]/g, "\\$&")}%`;

/** The caller's memories for the memory list and for `recall` without a query. Three queries (ids, rows, links). */
let lazyRetentionDay = "";

/**
 * Makes sure retention runs where no scheduler calls /api/cron (or a cron run was missed): the first memory
 * listing or recall index of a UTC day in a process queues that day's retention run, which the request's own
 * job drain then runs (on Vercel in `waitUntil`). The run covers every workspace, so once per process and day
 * is enough, and the day's dedupe key keeps it to one queued run at a time. Never fails the listing.
 */
export async function noteMemoryUse(db: Database, now: Date = new Date()): Promise<void> {
  const day = now.toISOString().slice(0, 10);
  if (lazyRetentionDay === day) return;
  lazyRetentionDay = day;
  try {
    await enqueue(db, {
      kind: MEMORY_RETENTION_JOB,
      runAt: now,
      dedupeKey: `${MEMORY_RETENTION_JOB}:${day}`,
      maxAttempts: 3,
    });
  } catch (error) {
    console.warn("[octavo] memory retention not queued", error);
  }
}

/** For tests: forget that today's run was queued. */
export const resetMemoryUse = () => {
  lazyRetentionDay = "";
};

export async function listMemories(
  db: Database,
  principal: Principal,
  input: ListMemoriesInput = {},
): Promise<{ items: MemorySummary[]; total: number }> {
  await noteMemoryUse(db);
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const where = and(...filterConditions(principal, input), kindCondition(input.kind));
  const order =
    input.sort === "title"
      ? [asc(sql`lower(${page.title})`), desc(page.updatedAt), desc(page.id)]
      : input.sort === "created"
        ? [desc(page.createdAt), desc(page.id)]
        : [desc(page.updatedAt), desc(page.id)];
  const picked = await db
    .select({ id: page.id, total: sql<number>`count(*) over ()`.mapWith(Number) })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(where)
    .orderBy(...(input.pinnedFirst ? [desc(page.memoryPinned)] : []), ...order)
    .limit(limit)
    .offset(Math.max(input.offset ?? 0, 0));
  const rows = await memoryRows(
    db,
    principal,
    picked.map((r) => r.id),
  );
  return { items: await summarize(db, principal, rows), total: picked[0]?.total ?? 0 };
}

export type MemoryKindCounts = Record<MemoryKindFilter, number>;

/** Entries per kind (and untyped) under the same filters as `listMemories`, for filter chips. One query. */
export async function countMemoryKinds(
  db: Database,
  principal: Principal,
  input: MemoryFilters = {},
): Promise<MemoryKindCounts> {
  const rows = await db
    .select({ kind: page.memoryKind, count: sql<number>`count(*)`.mapWith(Number) })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(and(...filterConditions(principal, input)))
    .groupBy(page.memoryKind);
  const counts = Object.fromEntries([...MEMORY_KINDS, "untyped"].map((k) => [k, 0])) as MemoryKindCounts;
  for (const row of rows) counts[row.kind ?? "untyped"] = row.count;
  return counts;
}

export type MemoryTagCount = { tag: string; count: number };

/**
 * Tags in use with their entry counts, most used first, under the same filters as `listMemories` (`kind`
 * narrows them; the tag filter itself does not, like kind chips). One query.
 */
export async function countMemoryTags(
  db: Database,
  principal: Principal,
  input: Omit<MemoryFilters, "tag"> & { kind?: MemoryKindFilter | undefined } = {},
  limit = 50,
): Promise<MemoryTagCount[]> {
  const tagged = db
    .select({ tag: sql<string>`unnest(${page.memoryTags})`.as("tag") })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(and(...filterConditions(principal, { ...input, tag: undefined }), kindCondition(input.kind)))
    .as("tagged");
  const rows = await db
    .select({ tag: tagged.tag, count: sql<number>`count(*)`.mapWith(Number) })
    .from(tagged)
    .groupBy(tagged.tag)
    .orderBy(desc(sql`count(*)`), asc(tagged.tag))
    .limit(limit);
  return rows;
}

export const MAX_TIMELINE_SIDE = 10;

export type MemoryTimeline = { anchor: MemorySummary; before: MemorySummary[]; after: MemorySummary[] };

/**
 * The entries created just before and after one entry, oldest first. `kind` narrows the neighbours (the
 * anchor is always included). Ties in creation time are ordered by id.
 */
export async function memoryTimeline(
  db: Database,
  principal: Principal,
  input: { around: string; before?: number; after?: number; kind?: MemoryKindFilter | undefined },
): Promise<MemoryTimeline> {
  const [anchor] = await db
    .select({ id: page.id })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(and(...filterConditions(principal, {}), eq(page.id, input.around)))
    .limit(1);
  if (!anchor) throw notFound("memory");
  const side = (n: number | undefined) => Math.min(Math.max(n ?? 3, 0), MAX_TIMELINE_SIDE);
  // Compared in SQL: Postgres keeps microseconds, a JS Date does not.
  const position = sql`(${page.createdAt}, ${page.id})`;
  const anchorPosition = sql`(select p.created_at, p.id from ${page} p where p.id = ${anchor.id})`;
  const neighbours = (direction: "before" | "after", limit: number) =>
    limit
      ? db
          .select({ id: page.id })
          .from(page)
          .innerJoin(space, eq(space.id, page.spaceId))
          .where(
            and(
              ...filterConditions(principal, {}),
              kindCondition(input.kind),
              direction === "before"
                ? sql`${position} < ${anchorPosition}`
                : sql`${position} > ${anchorPosition}`,
            ),
          )
          .orderBy(
            ...(direction === "before"
              ? [desc(page.createdAt), desc(page.id)]
              : [asc(page.createdAt), asc(page.id)]),
          )
          .limit(limit)
      : Promise.resolve([]);
  const [before, after] = await Promise.all([
    neighbours("before", side(input.before)),
    neighbours("after", side(input.after)),
  ]);
  const ids = [...before.reverse(), anchor, ...after].map((r) => r.id);
  const all = await summarize(db, principal, await memoryRows(db, principal, ids));
  const at = all.findIndex((m) => m.id === anchor.id);
  // The anchor was deleted between the queries.
  if (at < 0) throw notFound("memory");
  return { before: all.slice(0, at), anchor: all[at] as MemorySummary, after: all.slice(at + 1) };
}

export type RememberInput = {
  title: string;
  markdown: string;
  /** Update this memory instead of creating one. */
  id?: string;
  /** Set the kind; left out, an existing entry keeps its kind. */
  kind?: MemoryKind;
  /**
   * Tags (normalised, at most five). A new entry gets them; an update by id replaces the entry's tags; a
   * merge into a same-title entry adds them. Left out, an existing entry keeps its tags.
   */
  tags?: string[];
  /**
   * Days until the entry expires (hidden from AI, then trashed); null clears it. Left out: a new handoff
   * expires after `HANDOFF_DEFAULT_DAYS`, everything else keeps what it has.
   */
  expiresInDays?: number | null;
};

const DAY_MS = 86_400_000;

function expiryFor(
  input: RememberInput,
  current: { kind: MemoryKind | null; expiresAt: Date | null } | null,
) {
  if (input.expiresInDays === null) return null;
  if (input.expiresInDays !== undefined) {
    const days = Math.trunc(input.expiresInDays);
    if (!(days >= 1 && days <= MAX_EXPIRES_IN_DAYS))
      throw invalid("memory.expiry_invalid", `expires_in_days must be between 1 and ${MAX_EXPIRES_IN_DAYS}.`);
    return new Date(Date.now() + days * DAY_MS);
  }
  // A new handoff (or an entry that becomes one) gets the default; an expiry the person cleared stays clear.
  const becomesHandoff = input.kind === "handoff" && current?.kind !== "handoff";
  if (becomesHandoff && !current?.expiresAt) return new Date(Date.now() + HANDOFF_DEFAULT_DAYS * DAY_MS);
  return current ? current.expiresAt : null;
}

export type SimilarMemory = { id: string; title: string };

export type RememberResult = {
  page: WrittenPage;
  /** created: new memory; updated: `id` given, content replaced; merged: same title existed, appended. */
  outcome: "created" | "updated" | "merged";
  /** Secrets (and `<private>` blocks) removed before storing. */
  redacted: number;
  /** New entries only: existing memories that are probably about the same topic. */
  similar: SimilarMemory[];
};

/**
 * Stores a memory in the caller's private space. Secrets are removed from title and content first, so they
 * never reach the database, the search index or the version history. With `id` the memory's content (and
 * title) is replaced. Without it, a live memory with the same title is extended instead of duplicated (the AI
 * did not read it, so appending loses nothing); otherwise a new memory page is created.
 */
export async function remember(
  db: Database,
  principal: Principal,
  input: RememberInput,
  meta?: RequestMeta,
): Promise<RememberResult> {
  await assertAiMayWrite(db, principal, "personal");
  const personal = await ensurePersonalSpace(db, principal);
  // Throws when nothing would be left; edits below redact again, which finds nothing new.
  const clean = redactMemoryWrite({ title: input.title.trim(), markdown: input.markdown });
  const redacted = clean.count;
  const title = (clean.title ?? "").trim();
  const markdown = clean.markdown ?? "";
  const tags = input.tags === undefined ? undefined : normalizeTags(input.tags);
  const existingColumns = {
    id: page.id,
    kind: page.memoryKind,
    tags: page.memoryTags,
    expiresAt: page.expiresAt,
  };
  let target: { id: string; kind: MemoryKind | null; tags: string[]; expiresAt: Date | null } | null = null;
  if (input.id) {
    const [existing] = await db
      .select(existingColumns)
      .from(page)
      .innerJoin(space, eq(space.id, page.spaceId))
      .where(and(myMemories(principal), eq(page.id, input.id)))
      .limit(1);
    if (!existing) throw notFound("memory");
    target = existing;
  } else {
    const [sameTitle] = await db
      .select(existingColumns)
      .from(page)
      .innerJoin(space, eq(space.id, page.spaceId))
      .where(
        and(
          myMemories(principal),
          sql`lower(trim(regexp_replace(${page.title}, '\\s+', ' ', 'g'))) = ${titleKey(title)}`,
        ),
      )
      .orderBy(desc(page.updatedAt))
      .limit(1);
    target = sameTitle ?? null;
  }
  const expiresAt = expiryFor(input, target);
  if (!target) {
    const created = await createPage(
      db,
      principal,
      {
        spaceId: personal.id,
        title,
        markdown,
        isMemory: true,
        memoryKind: input.kind ?? null,
        memoryTags: tags ?? [],
        expiresAt,
      },
      meta,
    );
    const similar = await similarMemories(db, principal, title, created.id).catch((error: unknown) => {
      console.warn("[octavo] memory: similar entries skipped", error);
      return [];
    });
    return { page: created, outcome: "created", redacted, similar };
  }
  const merged = !input.id;
  let updated: WrittenPage = await editPage(
    db,
    principal,
    target.id,
    { mode: merged ? "append" : "replace", markdown, ...(merged || !title ? {} : { title }) },
    meta,
  );
  // Kind, tags and expiry are bookkeeping: set without a new version, `updatedAt` from the edit stays.
  const nextTags =
    tags === undefined
      ? undefined
      : merged
        ? normalizeTags([...target.tags, ...tags]).slice(0, MAX_MEMORY_TAGS)
        : tags;
  const bookkeeping = {
    ...(input.kind && input.kind !== updated.memoryKind ? { memoryKind: input.kind } : {}),
    ...(nextTags && nextTags.join("\n") !== updated.memoryTags.join("\n") ? { memoryTags: nextTags } : {}),
    ...((expiresAt?.getTime() ?? null) !== (updated.expiresAt?.getTime() ?? null) ? { expiresAt } : {}),
  };
  if (Object.keys(bookkeeping).length) {
    await db
      .update(page)
      .set({ ...bookkeeping, ...keepUpdatedAt })
      .where(eq(page.id, target.id));
    updated = { ...updated, ...bookkeeping };
  }
  return { page: updated, outcome: merged ? "merged" : "updated", redacted, similar: [] };
}

const SIMILAR_CANDIDATES = 50;

/**
 * Up to three memories whose titles share most of their meaningful words with `title` (stemmed, prefix
 * matched as search does). Deterministic and cheap: one indexed query over the caller's memories.
 */
export async function similarMemories(
  db: Database,
  principal: Principal,
  title: string,
  excludeId?: string,
  limit = 3,
): Promise<SimilarMemory[]> {
  const terms = queryTerms(title).filter((t) => t.length >= 3 || /\d/.test(t));
  if (!terms.length) return [];
  const rows = await db
    .select({ id: page.id, title: page.title })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(
      and(
        myMemories(principal),
        excludeId ? ne(page.id, excludeId) : undefined,
        or(...terms.map((t) => ilike(page.title, like(t)))),
      ),
    )
    .orderBy(desc(page.updatedAt))
    .limit(SIMILAR_CANDIDATES);
  const scored = rows
    .map((row) => {
      const theirs = queryTerms(row.title);
      const shared = terms.filter((t) => theirs.some((o) => o.startsWith(t) || t.startsWith(o))).length;
      const smaller = Math.min(terms.length, theirs.length) || 1;
      return { row, shared, score: shared / smaller, need: smaller >= 3 ? 2 : 1 };
    })
    .filter((s) => s.shared >= s.need && s.score >= 0.5);
  // Stable sort keeps the most recently updated first among equal scores.
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(({ row }) => ({ id: row.id, title: row.title }));
}

/** Moves a memory to the trash, where its owner can restore it. Only memories, never other notes. */
export async function forget(db: Database, principal: Principal, id: string, meta?: RequestMeta) {
  const [row] = await db
    .select({ id: page.id, title: page.title })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(and(myMemories(principal), eq(page.id, id)))
    .limit(1);
  if (!row) throw notFound("memory");
  await trashPage(db, principal, id, meta);
  return row;
}

/**
 * Sets or clears the kind of one of the caller's memories, from the app only. Not a content change: no new
 * version, no re-indexing, `updatedAt` stays. Like other changes in the private space it is not written to
 * the audit log that admins read.
 */
export async function setMemoryKind(
  db: Database,
  principal: Principal,
  id: string,
  kind: MemoryKind | null,
): Promise<{ id: string; kind: MemoryKind | null }> {
  assert(
    principal.via === "session",
    "api.browser_only",
    "Change the kind of a memory in Octavo in your browser.",
  );
  const [row] = await db
    .update(page)
    .set({ memoryKind: kind, ...keepUpdatedAt })
    .where(and(myMemoriesOnly(db, principal), eq(page.id, id)))
    .returning({ id: page.id, kind: page.memoryKind });
  if (!row) throw notFound("memory");
  return row;
}

export type MemoryFlags = {
  id: string;
  kind: MemoryKind | null;
  pinned: boolean;
  hiddenFromAi: boolean;
  tags: string[];
  expiresAt: Date | null;
};

export type UpdateMemoryInput = {
  kind?: MemoryKind | null;
  pinned?: boolean;
  hiddenFromAi?: boolean;
  /** Replaces the tags (normalised, at most five). */
  tags?: string[];
  /** null: never expires. */
  expiresAt?: Date | null;
};

/**
 * The person's controls on one of their memory entries, in the app only: kind, pin, hide from AI, tags and
 * expiry. Not a content change (no version, no re-indexing, `updatedAt` stays) and, like other changes in
 * the private space, not in the audit log that admins read.
 */
export async function updateMemory(
  db: Database,
  principal: Principal,
  id: string,
  input: UpdateMemoryInput,
): Promise<MemoryFlags> {
  assert(
    principal.via === "session",
    "api.browser_only",
    "Change your memory entries in Octavo in your browser.",
  );
  const set = {
    ...(input.kind !== undefined ? { memoryKind: input.kind } : {}),
    ...(input.pinned !== undefined ? { memoryPinned: input.pinned } : {}),
    ...(input.hiddenFromAi !== undefined ? { hiddenFromAi: input.hiddenFromAi } : {}),
    ...(input.tags !== undefined ? { memoryTags: normalizeTags(input.tags) } : {}),
    ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
  };
  const columns = {
    id: page.id,
    kind: page.memoryKind,
    pinned: page.memoryPinned,
    hiddenFromAi: page.hiddenFromAi,
    tags: page.memoryTags,
    expiresAt: page.expiresAt,
  };
  const where = and(myMemoriesOnly(db, principal), eq(page.id, id));
  const [row] = Object.keys(set).length
    ? await db
        .update(page)
        .set({ ...set, ...keepUpdatedAt })
        .where(where)
        .returning(columns)
    : await db.select(columns).from(page).where(where).limit(1);
  if (!row) throw notFound("memory");
  return row;
}

/**
 * Notes that an AI client read these memory entries in full. Ids that are not the caller's live memories are
 * ignored. Bookkeeping only: no version, no re-indexing, `updatedAt` stays.
 */
export async function recordMemoryReads(db: Database, principal: Principal, ids: string[]): Promise<void> {
  if (!ids.length) return;
  await db
    .update(page)
    .set({
      memoryReadAt: new Date(),
      memoryReadCount: sql`${page.memoryReadCount} + 1`,
      ...keepUpdatedAt,
    })
    .where(and(myMemoriesOnly(db, principal), inArray(page.id, [...new Set(ids)])));
}

export type MemorySettings = {
  /** Whether AI memory is on for the person: their choice, or the workspace default while undecided. */
  aiMemoryEnabled: boolean;
  /** The workspace switch set by admins; when off, the personal switch has no effect. */
  workspaceAiMemoryEnabled: boolean;
  /** The person's own choice; `undecided` until they turn it on or off (show the opt-in then). */
  choice: PersonalMemoryChoice;
  /** What applies while undecided: `ask` (off until they opt in) or `on`, set by admins. */
  workspaceDefault: AiMemoryDefault;
  /** Delete entries neither changed nor read by AI for this many months; null: never. */
  retentionMonths: number | null;
  /** The workspace cap admins set (applies to pinned entries too); null: none. */
  workspaceRetentionMaxMonths: number | null;
  /** What applies: the smaller of the two; null when neither is set. */
  effectiveRetentionMonths: number | null;
  /** Inbox notices when an AI client stores or changes memory. */
  notices: boolean;
};

const smaller = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b));

export async function getMemorySettings(db: Database, principal: Principal): Promise<MemorySettings> {
  const policy = await workspacePolicy(db, principal);
  return {
    aiMemoryEnabled: policy.personalMemoryEnabled,
    workspaceAiMemoryEnabled: policy.aiMemoryEnabled,
    choice: policy.personalMemoryChoice,
    workspaceDefault: policy.aiMemoryDefault,
    retentionMonths: policy.memoryRetentionMonths,
    workspaceRetentionMaxMonths: policy.memoryRetentionMaxMonths,
    effectiveRetentionMonths: smaller(policy.memoryRetentionMonths, policy.memoryRetentionMaxMonths),
    notices: policy.memoryNotices,
  };
}

export type MemorySettingsInput = {
  /** The person's choice; from now on no longer `undecided`. */
  aiMemoryEnabled?: boolean;
  /** One of `MEMORY_RETENTION_MONTHS`, or null for no personal limit. */
  retentionMonths?: number | null;
  notices?: boolean;
};

/** The person's own AI memory settings. Only in the app, never through an AI client. */
export async function setMemorySettings(
  db: Database,
  principal: Principal,
  input: MemorySettingsInput,
  meta?: RequestMeta,
): Promise<MemorySettings> {
  assert(
    principal.via === "session",
    "api.browser_only",
    "Change AI memory settings in Octavo in your browser.",
  );
  if (
    input.retentionMonths !== undefined &&
    input.retentionMonths !== null &&
    !(MEMORY_RETENTION_MONTHS as readonly number[]).includes(input.retentionMonths)
  ) {
    throw invalid(
      "memory.retention_invalid",
      `Keep memory for ${MEMORY_RETENTION_MONTHS.join(", ")} months, or without a limit.`,
      { months: MEMORY_RETENTION_MONTHS },
    );
  }
  const values = {
    ...(input.aiMemoryEnabled !== undefined ? { aiMemoryEnabled: input.aiMemoryEnabled } : {}),
    ...(input.retentionMonths !== undefined ? { memoryRetentionMonths: input.retentionMonths } : {}),
    ...(input.notices !== undefined ? { memoryNotices: input.notices } : {}),
  };
  if (Object.keys(values).length) {
    await db
      .insert(memberSettings)
      .values({ organizationId: principal.organizationId, userId: principal.userId, ...values })
      .onConflictDoUpdate({
        target: [memberSettings.organizationId, memberSettings.userId],
        set: { ...values, updatedAt: new Date() },
      });
  }
  // Admins can see who opted in or out of AI memory (a setting, not content), which helps when supporting
  // people. Retention and notices are the person's own business.
  if (input.aiMemoryEnabled !== undefined) {
    await appendAudit(
      db,
      principal,
      { action: "settings.ai_memory_personal", metadata: { aiMemoryEnabled: input.aiMemoryEnabled } },
      meta,
    );
  }
  forgetWorkspacePolicy(principal);
  return getMemorySettings(db, principal);
}

/** The most recently updated handoff of the last `HANDOFF_RECENT_DAYS` days, for the top of the index. */
export async function latestHandoff(db: Database, principal: Principal): Promise<MemorySummary | null> {
  const [row] = await db
    .select({ id: page.id })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(
      and(
        ...filterConditions(principal, {}),
        eq(page.memoryKind, "handoff"),
        gte(page.updatedAt, new Date(Date.now() - HANDOFF_RECENT_DAYS * DAY_MS)),
      ),
    )
    .orderBy(desc(page.updatedAt), desc(page.id))
    .limit(1);
  if (!row) return null;
  const [summary] = await summarize(db, principal, await memoryRows(db, principal, [row.id]));
  return summary ?? null;
}

/** The same person as an AI client sees them: hidden and expired entries left out. For previews in the app. */
export const asAiClient = (principal: Principal): Principal => ({
  ...principal,
  via: "api_key",
  spaceIds: null,
});

export type MemoryIndex = {
  text: string;
  items: MemorySummary[];
  total: number;
  handoff: MemorySummary | null;
  tags: MemoryTagCount[];
  /** False while AI memory is off for the person (any reason): AI clients then see no entries. */
  memoryEnabled: boolean;
  /** Why it is off, when it is. */
  offReason: MemoryOffReason | null;
};

/**
 * The index `recall` shows without a query: pinned entries first, the latest recent handoff on top (when
 * not filtered), the tags in use. Call it with an AI principal, or `asAiClient(person)` for the preview.
 */
export async function memoryIndexOf(
  db: Database,
  principal: Principal,
  filters: MemoryIndexFilters = {},
): Promise<MemoryIndex> {
  if (principal.via !== "session") {
    const policy = await workspacePolicy(db, principal);
    const offReason = aiWriteDenial(principal, policy, "personal") as MemoryOffReason | null;
    if (offReason) {
      const empty = { items: [], total: 0, handoff: null, tags: [], memoryEnabled: false };
      return { ...empty, text: memoryOffText(offReason), offReason };
    }
  }
  const filtered = Boolean(filters.kind || filters.since || filters.until || filters.tag);
  const [list, handoff, tags] = await Promise.all([
    listMemories(db, principal, { ...filters, pinnedFirst: true, limit: MEMORY_INDEX_LIMIT }),
    filtered ? Promise.resolve(null) : latestHandoff(db, principal),
    countMemoryTags(db, principal, {}, MEMORY_INDEX_TAGS),
  ]);
  return {
    text: renderMemoryIndex({ items: list.items, total: list.total, filters, handoff, tags }),
    items: list.items,
    total: list.total,
    handoff,
    tags,
    memoryEnabled: true,
    offReason: null,
  };
}
