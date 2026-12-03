import type { Database } from "@octavo/db";
import { page, pageChunk, searchJob, space } from "@octavo/db/schema";
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  type SQL,
} from "drizzle-orm";
import { accessibleSpaceIds, canManageWorkspace, readableSpaceCondition } from "../access.ts";
import type { Principal } from "../principal.ts";
import { type EmbedderStatus, embedderStatus } from "./embeddings.ts";
import { MAX_ATTEMPTS } from "./indexer.ts";

export type SearchStatus = EmbedderStatus & {
  /** Chunks stored, and how many of them carry a vector from the current model. */
  chunks: number;
  embeddedChunks: number;
  pages: { total: number; indexed: number; pending: number; failed: number };
  lastError: { message: string; pageId: string; pageTitle: string; at: Date } | null;
};

/**
 * Health of the search index. Admins see the whole workspace (they can re-index it); everyone else
 * sees the numbers for the spaces they can read.
 */
export async function searchStatus(db: Database, principal: Principal): Promise<SearchStatus> {
  const embedder = embedderStatus();
  const scope: SQL | undefined = canManageWorkspace(principal)
    ? undefined
    : inArray(page.spaceId, await accessibleSpaceIds(db, principal));
  const live = and(eq(page.organizationId, principal.organizationId), isNull(page.deletedAt), scope);

  const currentModel =
    embedder.model && embedder.dimensions
      ? and(eq(pageChunk.embeddingModel, embedder.model), eq(pageChunk.embeddingDims, embedder.dimensions))
      : undefined;

  const [[pages], [chunks], [embedded], [pending], [failed], [lastError]] = await Promise.all([
    db.select({ n: count() }).from(page).where(live),
    db
      .select({ n: count(), pages: countDistinct(pageChunk.pageId) })
      .from(pageChunk)
      .innerJoin(page, eq(page.id, pageChunk.pageId))
      .where(live),
    currentModel
      ? db
          .select({ n: count() })
          .from(pageChunk)
          .innerJoin(page, eq(page.id, pageChunk.pageId))
          .where(and(live, isNotNull(pageChunk.embedding), currentModel))
      : Promise.resolve([{ n: 0 }]),
    db
      .select({ n: count() })
      .from(searchJob)
      .innerJoin(page, eq(page.id, searchJob.pageId))
      .where(and(live, lt(searchJob.attempts, MAX_ATTEMPTS))),
    db
      .select({ n: count() })
      .from(searchJob)
      .innerJoin(page, eq(page.id, searchJob.pageId))
      .where(and(live, gte(searchJob.attempts, MAX_ATTEMPTS))),
    db
      .select({
        message: searchJob.lastError,
        pageId: page.id,
        pageTitle: page.title,
        at: searchJob.queuedAt,
      })
      .from(searchJob)
      .innerJoin(page, eq(page.id, searchJob.pageId))
      .innerJoin(space, eq(space.id, page.spaceId))
      // Admins count every page, but titles only come from pages they can read (never private notes).
      .where(and(live, isNotNull(searchJob.lastError), readableSpaceCondition(principal)))
      .orderBy(desc(searchJob.queuedAt))
      .limit(1),
  ]);

  return {
    ...embedder,
    chunks: chunks?.n ?? 0,
    embeddedChunks: embedded?.n ?? 0,
    pages: {
      total: pages?.n ?? 0,
      indexed: chunks?.pages ?? 0,
      pending: pending?.n ?? 0,
      failed: failed?.n ?? 0,
    },
    lastError: lastError?.message
      ? {
          message: lastError.message,
          pageId: lastError.pageId,
          pageTitle: lastError.pageTitle,
          at: lastError.at,
        }
      : null,
  };
}
