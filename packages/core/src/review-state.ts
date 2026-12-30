import { page, pageReview } from "@octavo/db/schema";
import { type SQL, sql } from "drizzle-orm";

/**
 * How far a page's content is vouched for. `verified`: checked and unchanged since. `changed`: edited after the
 * check. `due`: the check is older than its review date. No state: nobody checked it.
 */
export const REVIEW_STATES = ["verified", "changed", "due"] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];

/** Over `page` left-joined with `page_review`. */
export const reviewStateSql: SQL<ReviewState | null> = sql<ReviewState | null>`case
  when ${pageReview.pageId} is null then null
  when ${pageReview.dueAt} <= now() then 'due'
  when ${page.version} > ${pageReview.verifiedVersion} then 'changed'
  else 'verified' end`;

export const reviewStateOf = (
  review: { dueAt: Date | null; verifiedVersion: number },
  version: number,
  now = new Date(),
): ReviewState =>
  review.dueAt && review.dueAt.getTime() <= now.getTime()
    ? "due"
    : version > review.verifiedVersion
      ? "changed"
      : "verified";
