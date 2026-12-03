import { createHash } from "node:crypto";
import type { Database } from "@octavo/db";
import { page, pageChunk, searchJob } from "@octavo/db/schema";
import { and, asc, eq, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { chunkMarkdown, embeddingText, TITLE_ORDINAL } from "./chunker.ts";
import { type EmbeddingProvider, embedderStatus, getEmbedder, reportEmbedderFailure } from "./embeddings.ts";
import { detectLanguage } from "./language.ts";

/** Stored for chunks in neither German nor English, so the sweep knows the language was checked. */
const UNKNOWN_LANGUAGE = "other";

/** A job that failed this often stays in the queue with its error until the page changes or a re-index. */
export const MAX_ATTEMPTS = 5;
const BATCH = 8;
const IDLE_POLL_MS = 2_000;
const SWEEP_EVERY_MS = 5 * 60 * 1000;
/** A claimed job whose worker died is picked up again after this. */
const STALE_LOCK_MS = 2 * 60 * 1000;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export type IndexOutcome = { chunks: number; embedded: number; reused: number; removed: boolean };

/**
 * Re-chunks one page and stores its chunks. Embeddings are reused for chunks whose text did not change
 * (hash diff), so editing one paragraph re-embeds one chunk. Trashed or missing pages lose their chunks.
 * When the embedder is unavailable, chunks are stored without vectors (keyword search still works) and the
 * error is rethrown after the write so the job is retried.
 */
export async function indexPage(
  db: Database,
  pageId: string,
  embedder: EmbeddingProvider | null,
): Promise<IndexOutcome> {
  const [row] = await db
    .select({
      id: page.id,
      organizationId: page.organizationId,
      spaceId: page.spaceId,
      title: page.title,
      markdown: page.contentMarkdown,
      deletedAt: page.deletedAt,
    })
    .from(page)
    .where(eq(page.id, pageId))
    .limit(1);
  if (!row || row.deletedAt) {
    await db.delete(pageChunk).where(eq(pageChunk.pageId, pageId));
    return { chunks: 0, embedded: 0, reused: 0, removed: true };
  }

  // A chunk too short to tell (a table of codes) takes the language of the page.
  const pageLanguage = detectLanguage(row.markdown.slice(0, 4000)) ?? UNKNOWN_LANGUAGE;
  const chunks = chunkMarkdown(row.markdown).map((c) => {
    const text = embeddingText(row.title, c);
    return { ...c, text, hash: sha256(text), language: detectLanguage(c.content) ?? pageLanguage };
  });
  // The title row: embedded on its own, no text (so the keyword lanes never see it).
  const title = row.title.trim();
  if (chunks.length && title) {
    chunks.unshift({
      ordinal: TITLE_ORDINAL,
      headingPath: "",
      heading: null,
      content: "",
      tokenCount: 0,
      text: title,
      hash: sha256(`title:${title}`),
      language: detectLanguage(title) ?? pageLanguage,
    });
  }
  const existing = await db
    .select({
      ordinal: pageChunk.ordinal,
      hash: pageChunk.contentHash,
      spaceId: pageChunk.spaceId,
      headingPath: pageChunk.headingPath,
      language: pageChunk.language,
      embedding: pageChunk.embedding,
      model: pageChunk.embeddingModel,
      dims: pageChunk.embeddingDims,
    })
    .from(pageChunk)
    .where(eq(pageChunk.pageId, pageId));

  type Vector = { embedding: number[]; model: string; dims: number };
  const current = (v: Vector | undefined) =>
    Boolean(v && (!embedder || (v.model === embedder.model && v.dims === embedder.dimensions)));
  // Without an embedder, existing vectors are kept as they are; they become useful again when it is back.
  const vectors = new Map<string, Vector>();
  for (const e of existing) {
    const v =
      e.embedding && e.model && e.dims ? { embedding: e.embedding, model: e.model, dims: e.dims } : undefined;
    if (v && current(v)) vectors.set(e.hash, v);
  }
  const pending = embedder ? chunks.filter((c) => !vectors.has(c.hash)) : [];
  let failure: unknown = null;
  if (embedder && pending.length) {
    try {
      const out = await embedder.embed(
        pending.map((c) => c.text),
        "passage",
      );
      pending.forEach((c, i) => {
        const embedding = out[i];
        if (embedding) vectors.set(c.hash, { embedding, model: embedder.model, dims: embedder.dimensions });
      });
    } catch (error) {
      failure = error;
      reportEmbedderFailure(error);
    }
  }

  const unchanged =
    existing.length === chunks.length &&
    chunks.every((c) => {
      const e = existing.find((x) => x.ordinal === c.ordinal);
      return (
        e?.hash === c.hash &&
        e.spaceId === row.spaceId &&
        e.headingPath === c.headingPath &&
        e.language === c.language &&
        e.model === (vectors.get(c.hash)?.model ?? null)
      );
    });
  if (!unchanged) {
    await db.transaction(async (tx) => {
      await tx.delete(pageChunk).where(eq(pageChunk.pageId, pageId));
      if (!chunks.length) return;
      await tx.insert(pageChunk).values(
        chunks.map((c) => {
          const v = vectors.get(c.hash);
          return {
            pageId,
            organizationId: row.organizationId,
            spaceId: row.spaceId,
            ordinal: c.ordinal,
            headingPath: c.headingPath,
            content: c.content,
            contentHash: c.hash,
            tokenCount: c.tokenCount,
            language: c.language,
            embedding: v?.embedding ?? null,
            embeddingModel: v?.model ?? null,
            embeddingDims: v?.dims ?? null,
          };
        }),
      );
    });
  }
  if (failure) throw failure;
  return {
    chunks: chunks.length,
    embedded: pending.length,
    reused: chunks.length - pending.length,
    removed: false,
  };
}

type ClaimedJob = { pageId: string; queuedAt: Date; attempts: number };

/** Claims due jobs atomically. `SKIP LOCKED` lets several app nodes share one queue on Postgres. */
async function claimJobs(db: Database, limit: number, pageIds?: string[]): Promise<ClaimedJob[]> {
  const due = db
    .select({ pageId: searchJob.pageId })
    .from(searchJob)
    .where(
      and(
        pageIds ? inArray(searchJob.pageId, pageIds) : undefined,
        lte(searchJob.queuedAt, sql`now()`),
        lt(searchJob.attempts, MAX_ATTEMPTS),
        or(isNull(searchJob.lockedAt), lt(searchJob.lockedAt, new Date(Date.now() - STALE_LOCK_MS))),
      ),
    )
    .orderBy(asc(searchJob.queuedAt))
    .limit(limit)
    .for("update", { skipLocked: true });
  return db
    .update(searchJob)
    .set({ lockedAt: new Date(), attempts: sql`${searchJob.attempts} + 1` })
    .where(inArray(searchJob.pageId, due))
    .returning({ pageId: searchJob.pageId, queuedAt: searchJob.queuedAt, attempts: searchJob.attempts });
}

/** Matches the claimed job only if nobody re-queued the page in the meantime (a newer save wins). */
const sameJob = (job: ClaimedJob) =>
  and(eq(searchJob.pageId, job.pageId), lt(searchJob.queuedAt, new Date(job.queuedAt.getTime() + 1)));

const backoffMs = (attempts: number) => 30_000 * 4 ** Math.max(0, attempts - 1);

/** Processes up to `limit` due jobs. Returns how many were handled. */
export async function processSearchJobs(db: Database, limit = BATCH): Promise<number> {
  const jobs = await claimJobs(db, limit);
  if (!jobs.length) return 0;
  const embedder = await getEmbedder({ wait: true });
  for (const job of jobs) {
    try {
      await indexPage(db, job.pageId, embedder);
      await db.delete(searchJob).where(sameJob(job));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await db
        .update(searchJob)
        .set({
          lockedAt: null,
          lastError: message.slice(0, 1000),
          queuedAt: new Date(Date.now() + backoffMs(job.attempts)),
        })
        .where(sameJob(job));
    }
  }
  return jobs.length;
}

/** Queue reasons of bulk work; every other reason is somebody saving a page. */
const BULK_REASONS = ["reindex", "backfill"];
/** A search indexes at most this many freshly saved pages itself... */
const INLINE_MAX_PAGES = 5;
/** ...and waits at most this long for ones the worker is indexing right now. */
const INLINE_WAIT_MS = 1_500;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Read your writes: before a search, pages in `spaceIds` that were saved but not indexed yet are indexed
 * right here (a few at most), and pages the worker is indexing at this moment are waited for briefly. Bulk
 * re-indexing is left to the worker, so a full re-index never slows searches down. Never throws.
 */
export async function indexPendingWrites(
  db: Database,
  organizationId: string,
  spaceIds: string[],
): Promise<void> {
  if (!spaceIds.length) return;
  try {
    const pending = await db
      .select({ pageId: searchJob.pageId, locked: searchJob.lockedAt })
      .from(searchJob)
      .innerJoin(page, eq(page.id, searchJob.pageId))
      .where(
        and(
          eq(page.organizationId, organizationId),
          inArray(page.spaceId, spaceIds),
          notInArray(searchJob.reason, BULK_REASONS),
          lt(searchJob.attempts, MAX_ATTEMPTS),
          lte(searchJob.queuedAt, sql`now()`),
        ),
      )
      .limit(INLINE_MAX_PAGES);
    if (!pending.length) return;
    const free = pending.filter((p) => !p.locked).map((p) => p.pageId);
    const jobs = free.length ? await claimJobs(db, INLINE_MAX_PAGES, free) : [];
    if (jobs.length) {
      const embedder = await getEmbedder({ wait: false });
      // Configured but still loading or down: keep the job so the worker adds the vectors later.
      const keepJob = !embedder && embedderStatus().state !== "disabled";
      for (const job of jobs) {
        try {
          await indexPage(db, job.pageId, embedder);
          if (keepJob) await db.update(searchJob).set({ lockedAt: null }).where(sameJob(job));
          else await db.delete(searchJob).where(sameJob(job));
        } catch {
          // The worker retries it with backoff; the search goes on with what is indexed.
          await db.update(searchJob).set({ lockedAt: null }).where(sameJob(job));
        }
      }
    }
    const busy = pending.filter((p) => p.locked).map((p) => p.pageId);
    for (const deadline = Date.now() + INLINE_WAIT_MS; busy.length && Date.now() < deadline;) {
      await sleep(50);
      const still = await db
        .select({ pageId: searchJob.pageId })
        .from(searchJob)
        .where(and(inArray(searchJob.pageId, busy), isNotNull(searchJob.lockedAt)));
      if (!still.length) break;
    }
  } catch (error) {
    console.warn(
      `[octavo] search: could not index recent changes before a search: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function enqueue(db: Database, pageIds: string[], reason: string): Promise<number> {
  const queuedAt = new Date();
  for (let i = 0; i < pageIds.length; i += 500) {
    await db
      .insert(searchJob)
      .values(pageIds.slice(i, i + 500).map((pageId) => ({ pageId, reason, queuedAt, attempts: 0 })))
      .onConflictDoUpdate({
        target: searchJob.pageId,
        set: { reason, queuedAt, attempts: 0, lockedAt: null, lastError: null },
      });
  }
  return pageIds.length;
}

/** Queues every live page (of one workspace, or all) for re-indexing. Returns the number of pages queued. */
export async function reindexAll(db: Database, organizationId?: string): Promise<number> {
  const rows = await db
    .select({ id: page.id })
    .from(page)
    .where(and(isNull(page.deletedAt), organizationId ? eq(page.organizationId, organizationId) : undefined));
  return enqueue(
    db,
    rows.map((r) => r.id),
    "reindex",
  );
}

/**
 * Housekeeping: drops chunks of trashed pages, and queues pages that are not indexed yet or were embedded
 * with another model (or without one, while the embedder was down).
 */
export async function sweepSearchIndex(db: Database, embedder: EmbeddingProvider | null): Promise<number> {
  await db
    .delete(pageChunk)
    .where(inArray(pageChunk.pageId, db.select({ id: page.id }).from(page).where(isNotNull(page.deletedAt))));
  const notQueued = sql`not exists (select 1 from ${searchJob} where ${searchJob.pageId} = ${page.id})`;
  const missing = await db
    .select({ id: page.id })
    .from(page)
    .where(
      and(
        isNull(page.deletedAt),
        ne(page.contentMarkdown, ""),
        notQueued,
        sql`not exists (select 1 from ${pageChunk} where ${pageChunk.pageId} = ${page.id})`,
      ),
    );
  // Chunks indexed before their language was stored; their vectors are reused, nothing is re-embedded.
  const unlabelled = await db
    .selectDistinct({ id: page.id })
    .from(pageChunk)
    .innerJoin(page, eq(page.id, pageChunk.pageId))
    .where(and(isNull(page.deletedAt), notQueued, isNull(pageChunk.language)));
  const stale = embedder
    ? await db
        .selectDistinct({ id: page.id })
        .from(pageChunk)
        .innerJoin(page, eq(page.id, pageChunk.pageId))
        .where(
          and(
            isNull(page.deletedAt),
            notQueued,
            or(
              isNull(pageChunk.embedding),
              ne(pageChunk.embeddingModel, embedder.model),
              ne(pageChunk.embeddingDims, embedder.dimensions),
            ),
          ),
        )
    : [];
  // Pages indexed before titles got a vector of their own; only the title is embedded.
  const untitled = await db
    .selectDistinct({ id: page.id })
    .from(pageChunk)
    .innerJoin(page, eq(page.id, pageChunk.pageId))
    .where(
      and(
        isNull(page.deletedAt),
        notQueued,
        ne(sql`trim(${page.title})`, ""),
        sql`not exists (select 1 from ${pageChunk} t where t.page_id = ${page.id} and t.ordinal = ${TITLE_ORDINAL})`,
      ),
    );
  const ids = [...new Set([...missing, ...unlabelled, ...stale, ...untitled].map((r) => r.id))];
  return ids.length ? enqueue(db, ids, "backfill") : 0;
}

/**
 * Vacuums the search tables and refreshes their planner statistics. PGlite runs no autovacuum: without
 * statistics the planner joins pages before using the vector and full-text indexes (seconds instead of
 * milliseconds at a few thousand pages), and after a re-index the dead chunk rows and index entries stay
 * (search 60% slower after re-embedding 25k chunks). On Postgres it only repeats what autovacuum does.
 */
export async function maintainSearchTables(db: Database): Promise<void> {
  await db.execute(sql`vacuum (analyze) page, page_chunk`);
  await db.execute(sql`analyze space, space_member`);
}

/** Done after bulk indexing, not for single edits: it takes ~1.5 s at 25k chunks and PGlite waits for it. */
const ANALYZE_EVERY_PAGES = 2_000;
const ANALYZE_IDLE_PAGES = 100;

export type SearchWorker = {
  stop: () => Promise<void>;
  /** Works the queue off now instead of at the next poll; resolves once it is empty or `maxMs` passed. */
  drain: (maxMs?: number) => Promise<void>;
};
type Worker = SearchWorker;
const store = globalThis as typeof globalThis & { __octavoSearchWorker?: Worker };

/**
 * In-process indexing loop: polls the queue, indexes in small batches, sweeps every few minutes.
 * One per process; calling it again returns the running worker.
 */
export function startSearchWorker(db: Database): Worker {
  if (store.__octavoSearchWorker) return store.__octavoSearchWorker;
  let running = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let current: Promise<void> = Promise.resolve();
  let lastSweep = 0;
  // Pages indexed since the statistics were last refreshed; the first round refreshes them at boot.
  let unanalyzed = ANALYZE_EVERY_PAGES;
  let busy = false;

  const loop = async () => {
    timer = null;
    busy = false;
    try {
      if (Date.now() - lastSweep > SWEEP_EVERY_MS) {
        lastSweep = Date.now();
        await sweepSearchIndex(db, await getEmbedder({ wait: true }));
      }
      const indexed = await processSearchJobs(db);
      busy = indexed > 0;
      unanalyzed += indexed;
      if (unanalyzed >= ANALYZE_EVERY_PAGES || (!busy && unanalyzed >= ANALYZE_IDLE_PAGES)) {
        unanalyzed = 0;
        await maintainSearchTables(db);
      }
    } catch (error) {
      console.warn(`[octavo] search worker: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (running) {
      timer = setTimeout(tick, busy ? 0 : IDLE_POLL_MS);
      // The worker never keeps the process alive on its own.
      timer.unref();
    }
  };
  const tick = () => {
    current = loop();
  };
  tick();

  const worker: Worker = {
    async drain(maxMs = 20_000) {
      const deadline = Date.now() + maxMs;
      do {
        // A pending timer means no round is running: start one now.
        if (timer) {
          clearTimeout(timer);
          tick();
        }
        await Promise.race([current, sleep(Math.max(0, deadline - Date.now()))]);
      } while (running && busy && Date.now() < deadline);
    },
    async stop() {
      running = false;
      if (timer) clearTimeout(timer);
      await current;
      if (store.__octavoSearchWorker === worker) store.__octavoSearchWorker = undefined;
    },
  };
  store.__octavoSearchWorker = worker;
  return worker;
}
