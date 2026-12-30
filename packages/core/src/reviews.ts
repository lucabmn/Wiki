import type { Database } from "@octavo/db";
import { auditLog, inboxNotice, member, page, pageReview, space, user } from "@octavo/db/schema";
import {
  aliasedTable,
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { assert, canEditPage, readablePageCondition } from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { REVIEW_INTERVALS } from "./company-ai-options.ts";
import { conflict, invalid, notFound } from "./errors.ts";
import { REVIEW_DUE_NOTICE } from "./notices.ts";
import { loadPage } from "./pages.ts";
import type { Principal } from "./principal.ts";
import { type ReviewState, reviewStateOf, reviewStateSql } from "./review-state.ts";
import { listSpaces } from "./spaces.ts";

/*
 * Checked pages: a person confirms that a page is right, for some months or without a date. Search results,
 * `fetch` and the page itself show the state, so people and AI can tell checked knowledge from the rest. Only
 * people check pages, never AI clients.
 */

export type PageReview = {
  state: ReviewState;
  verifiedAt: Date;
  verifiedByName: string | null;
  ownerId: string | null;
  ownerName: string | null;
  intervalMonths: number | null;
  dueAt: Date | null;
};

const verifier = aliasedTable(user, "verifier");
const owner = aliasedTable(user, "review_owner");

/** The reviews of pages the caller already proved to be readable. */
export async function reviewsOf(db: Database, pageIds: string[]): Promise<Map<string, PageReview>> {
  if (!pageIds.length) return new Map();
  const rows = await db
    .select({
      pageId: pageReview.pageId,
      version: page.version,
      verifiedVersion: pageReview.verifiedVersion,
      verifiedAt: pageReview.verifiedAt,
      verifiedByName: verifier.name,
      ownerId: pageReview.ownerId,
      ownerName: owner.name,
      intervalMonths: pageReview.intervalMonths,
      dueAt: pageReview.dueAt,
    })
    .from(pageReview)
    .innerJoin(page, eq(page.id, pageReview.pageId))
    .leftJoin(verifier, eq(verifier.id, pageReview.verifiedBy))
    .leftJoin(owner, eq(owner.id, pageReview.ownerId))
    .where(inArray(pageReview.pageId, pageIds));
  return new Map(
    rows.map(({ pageId, version, verifiedVersion, ...row }) => [
      pageId,
      { state: reviewStateOf({ dueAt: row.dueAt, verifiedVersion }, version), ...row },
    ]),
  );
}

export function addMonths(from: Date, months: number): Date {
  const date = new Date(from);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return date;
}

export type VerifyInput = {
  /** The page version the person looked at. */
  version: number;
  /** Check again after this many months; null: no date. */
  intervalMonths: number | null;
  /** Who keeps the page right; default: the owner so far, or the caller. */
  ownerId?: string;
};

const PEOPLE_ONLY = "Check pages in Octavo in your browser.";

/** Confirms that the page is right as it stands. */
export async function verifyPage(
  db: Database,
  principal: Principal,
  pageId: string,
  input: VerifyInput,
  meta?: RequestMeta,
): Promise<PageReview> {
  assert(principal.via === "session", "api.browser_only", PEOPLE_ONLY);
  const access = await loadPage(db, principal, pageId);
  if (access.space.kind !== "standard")
    throw invalid("review.shared_wiki_only", "Only pages of the shared wiki can be checked.");
  assert(canEditPage(access, principal), "page.edit_not_allowed", "You cannot edit this page.");
  if (
    input.intervalMonths !== null &&
    !(REVIEW_INTERVALS as readonly number[]).includes(input.intervalMonths)
  ) {
    throw invalid("review.interval_invalid", `Choose ${REVIEW_INTERVALS.join(", ")} months, or no date.`);
  }
  // Someone vouches for what they read, not for what was saved in the meantime.
  if (access.page.version !== input.version) {
    throw conflict(
      "page.changed_elsewhere",
      "This page was changed by someone else. Reload to see the latest version.",
      { currentVersion: access.page.version },
    );
  }
  const current = (await reviewsOf(db, [pageId])).get(pageId);
  const ownerId = input.ownerId ?? current?.ownerId ?? principal.userId;
  if (ownerId !== principal.userId) {
    const [row] = await db
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.organizationId, principal.organizationId), eq(member.userId, ownerId)))
      .limit(1);
    if (!row) throw invalid("subject.person_unknown", "This person is not a member of the workspace.");
  }
  const now = new Date();
  const values = {
    ownerId,
    verifiedAt: now,
    verifiedBy: principal.userId,
    verifiedVersion: input.version,
    intervalMonths: input.intervalMonths,
    dueAt: input.intervalMonths ? addMonths(now, input.intervalMonths) : null,
    remindedAt: null,
    updatedAt: now,
  };
  await db
    .insert(pageReview)
    .values({ pageId, organizationId: principal.organizationId, ...values })
    .onConflictDoUpdate({ target: pageReview.pageId, set: values });
  await appendAudit(
    db,
    principal,
    {
      action: "page.verify",
      target: { type: "page", id: pageId, label: access.page.title },
      metadata: { version: input.version, months: input.intervalMonths },
    },
    meta,
  );
  const saved = (await reviewsOf(db, [pageId])).get(pageId);
  if (!saved) throw notFound("page");
  return saved;
}

/** Takes the check back: the page counts as unchecked again. */
export async function removeReview(db: Database, principal: Principal, pageId: string, meta?: RequestMeta) {
  assert(principal.via === "session", "api.browser_only", PEOPLE_ONLY);
  const access = await loadPage(db, principal, pageId);
  assert(canEditPage(access, principal), "page.edit_not_allowed", "You cannot edit this page.");
  const removed = await db
    .delete(pageReview)
    .where(eq(pageReview.pageId, pageId))
    .returning({ id: pageReview.pageId });
  if (!removed.length) return;
  await appendAudit(
    db,
    principal,
    { action: "page.unverify", target: { type: "page", id: pageId, label: access.page.title } },
    meta,
  );
}

const shared = (principal: Principal, where?: SQL) =>
  and(
    eq(space.kind, "standard"),
    eq(page.status, "published"),
    isNull(page.deletedAt),
    readablePageCondition(principal),
    where,
  );

export type ReviewListItem = {
  id: string;
  title: string;
  icon: string | null;
  spaceName: string;
  state: ReviewState;
  verifiedAt: Date;
  dueAt: Date | null;
  ownerId: string | null;
  ownerName: string | null;
};

/** Checked pages the caller can read: what needs another look first, then by date. */
export async function listReviews(
  db: Database,
  principal: Principal,
  input: { mine?: boolean; attention?: boolean; limit?: number } = {},
): Promise<ReviewListItem[]> {
  return db
    .select({
      id: page.id,
      title: page.title,
      icon: page.icon,
      spaceName: space.name,
      state: sql<ReviewState>`${reviewStateSql}`,
      verifiedAt: pageReview.verifiedAt,
      dueAt: pageReview.dueAt,
      ownerId: pageReview.ownerId,
      ownerName: owner.name,
    })
    .from(pageReview)
    .innerJoin(page, eq(page.id, pageReview.pageId))
    .innerJoin(space, eq(space.id, page.spaceId))
    .leftJoin(owner, eq(owner.id, pageReview.ownerId))
    .where(
      shared(
        principal,
        and(
          input.mine ? eq(pageReview.ownerId, principal.userId) : undefined,
          input.attention ? sql`${reviewStateSql} <> 'verified'` : undefined,
        ),
      ),
    )
    .orderBy(
      sql`case ${reviewStateSql} when 'due' then 0 when 'changed' then 1 else 2 end`,
      sql`${pageReview.dueAt} asc nulls last`,
      asc(page.title),
    )
    .limit(Math.min(input.limit ?? 100, 200));
}

export type UncheckedItem = {
  id: string;
  title: string;
  icon: string | null;
  spaceName: string;
  /** How often AI clients read it lately. */
  aiReads: number;
  updatedAt: Date;
};

const AI_READS_DAYS = 90;

/** Pages nobody checked yet that the caller could check: what AI reads most comes first. */
export async function listUnchecked(
  db: Database,
  principal: Principal,
  input: { limit?: number } = {},
): Promise<UncheckedItem[]> {
  const editable = (await listSpaces(db, principal))
    .filter((s) => s.kind === "standard" && s.canEdit)
    .map((s) => s.id);
  if (!editable.length) return [];
  const reads = db
    .select({ pageId: auditLog.targetId, n: sql<number>`count(*)::int`.as("n") })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.organizationId, principal.organizationId),
        gte(auditLog.createdAt, new Date(Date.now() - AI_READS_DAYS * 86_400_000)),
        inArray(auditLog.action, ["ai.fetch", "ai.use_skill"]),
      ),
    )
    .groupBy(auditLog.targetId)
    .as("ai_reads");
  return db
    .select({
      id: page.id,
      title: page.title,
      icon: page.icon,
      spaceName: space.name,
      aiReads: sql<number>`coalesce(${reads.n}, 0)`.mapWith(Number),
      updatedAt: page.updatedAt,
    })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .leftJoin(pageReview, eq(pageReview.pageId, page.id))
    .leftJoin(reads, eq(reads.pageId, page.id))
    .where(shared(principal, and(isNull(pageReview.pageId), inArray(page.spaceId, editable))))
    .orderBy(sql`coalesce(${reads.n}, 0) desc`, desc(page.updatedAt), page.id)
    .limit(Math.min(input.limit ?? 50, 200));
}

export type ReviewCounts = {
  pages: number;
  verified: number;
  attention: number;
  /** Of `attention`, the pages the caller looks after. */
  mine: number;
};

export async function countReviews(db: Database, principal: Principal): Promise<ReviewCounts> {
  const [row] = await db
    .select({
      pages: sql<number>`count(*)::int`,
      verified: sql<number>`count(*) filter (where ${reviewStateSql} = 'verified')::int`,
      attention: sql<number>`count(*) filter (where ${reviewStateSql} in ('due', 'changed'))::int`,
      mine: sql<number>`count(*) filter (where ${reviewStateSql} in ('due', 'changed') and ${pageReview.ownerId} = ${principal.userId})::int`,
    })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .leftJoin(pageReview, eq(pageReview.pageId, page.id))
    .where(shared(principal));
  return row ?? { pages: 0, verified: 0, attention: 0, mine: 0 };
}

/**
 * One Inbox notice per person and day for the pages whose check ran out: the owner, or whoever checked last.
 * Each due date reminds once. Counts only; the list behind the link applies the reader's access.
 */
export async function remindDueReviews(db: Database, now: Date = new Date()): Promise<number> {
  const due = await db
    .select({
      pageId: pageReview.pageId,
      organizationId: pageReview.organizationId,
      userId: member.userId,
    })
    .from(pageReview)
    .innerJoin(page, eq(page.id, pageReview.pageId))
    .innerJoin(
      member,
      and(
        eq(member.organizationId, pageReview.organizationId),
        eq(member.userId, sql`coalesce(${pageReview.ownerId}, ${pageReview.verifiedBy})`),
      ),
    )
    .where(
      and(
        isNotNull(pageReview.dueAt),
        lte(pageReview.dueAt, now),
        or(isNull(pageReview.remindedAt), sql`${pageReview.remindedAt} < ${pageReview.dueAt}`),
        isNull(page.deletedAt),
      ),
    )
    .limit(5000);
  const perPerson = new Map<string, { organizationId: string; userId: string; pageIds: string[] }>();
  for (const row of due) {
    const key = `${row.organizationId}:${row.userId}`;
    const entry = perPerson.get(key) ?? { ...row, pageIds: [] };
    entry.pageIds.push(row.pageId);
    perPerson.set(key, entry);
  }
  const day = now.toISOString().slice(0, 10);
  for (const { organizationId, userId, pageIds } of perPerson.values()) {
    await db.transaction(async (tx) => {
      await tx
        .insert(inboxNotice)
        .values({
          organizationId,
          userId,
          kind: REVIEW_DUE_NOTICE,
          key: `${REVIEW_DUE_NOTICE}:${day}`,
          count: pageIds.length,
          data: { pages: pageIds.length },
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [inboxNotice.organizationId, inboxNotice.userId, inboxNotice.key],
          set: { count: pageIds.length, data: { pages: pageIds.length }, readAt: null, updatedAt: now },
        });
      await tx.update(pageReview).set({ remindedAt: now }).where(inArray(pageReview.pageId, pageIds));
    });
  }
  return perPerson.size;
}
