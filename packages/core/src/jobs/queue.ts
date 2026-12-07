import { randomUUID } from "node:crypto";
import type { Database } from "@octavo/db";
import { job } from "@octavo/db/schema";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";

export type Job = typeof job.$inferSelect;

export type JobContext = {
  db: Database;
  job: Pick<Job, "id" | "kind" | "organizationId" | "attempts" | "maxAttempts" | "runAt">;
};

export type JobHandler<P = unknown> = (payload: P, ctx: JobContext) => Promise<unknown>;

/** Thrown by a handler when retrying cannot help (bad payload, deleted target): fails the job at once. */
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentJobError";
  }
}

const store = globalThis as typeof globalThis & {
  __octavoJobHandlers?: Map<string, JobHandler>;
  __octavoJobWake?: () => void;
};
const handlers = (store.__octavoJobHandlers ??= new Map());

/** Registers the handler for one job kind. A later registration replaces the earlier one (hot reload). */
export function registerJobHandler<P>(kind: string, handler: JobHandler<P>): void {
  handlers.set(kind, handler as JobHandler);
}

export const registeredJobKinds = () => [...handlers.keys()];

/** Lets the running worker pick up new work right away instead of at its next poll. */
export function setJobWakeHook(wake: (() => void) | undefined) {
  store.__octavoJobWake = wake;
}

export type EnqueueInput = {
  kind: string;
  payload?: unknown;
  runAt?: Date;
  /** At most one queued or running job per key; a second enqueue is dropped. */
  dedupeKey?: string;
  organizationId?: string | null;
  maxAttempts?: number;
};

/** Queues a job. Returns its id, or null when a job with the same dedupe key is already waiting or running. */
export async function enqueue(db: Database, input: EnqueueInput): Promise<string | null> {
  const values = {
    kind: input.kind,
    payload: input.payload ?? {},
    runAt: input.runAt ?? new Date(),
    organizationId: input.organizationId ?? null,
    maxAttempts: input.maxAttempts ?? 5,
    dedupeKey: input.dedupeKey ?? null,
  };
  const insert = db.insert(job).values(values);
  const rows = input.dedupeKey
    ? await insert
        // A job that already failed for good does not block the key: it is replaced by the new one.
        .onConflictDoUpdate({
          target: job.dedupeKey,
          set: {
            ...values,
            attempts: 0,
            lockedAt: null,
            lockedBy: null,
            lastError: null,
            failedAt: null,
            createdAt: new Date(),
          },
          setWhere: isNotNull(job.failedAt),
        })
        .returning({ id: job.id })
    : await insert.returning({ id: job.id });
  const id = rows[0]?.id ?? null;
  if (id) {
    pendingSinceDrain++;
    if (values.runAt.getTime() <= Date.now()) store.__octavoJobWake?.();
  }
  return id;
}

let pendingSinceDrain = 0;
/** Jobs enqueued by this process since the last call; lets serverless skip a drain when nothing was queued. */
export function takeEnqueuedCount(): number {
  const n = pendingSinceDrain;
  pendingSinceDrain = 0;
  return n;
}

/** A claimed job whose worker died is picked up again after this. */
export const STALE_LOCK_MS = 5 * 60 * 1000;
const BACKOFF_BASE_MS = 15_000;
const BACKOFF_MAX_MS = 60 * 60 * 1000;

/** 15 s, 1 min, 4 min, 16 min, then hourly. */
export const backoffMs = (attempts: number) =>
  Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 4 ** Math.max(0, attempts - 1));

const staleBefore = () => new Date(Date.now() - STALE_LOCK_MS);

/**
 * Claims up to `limit` due jobs of the kinds this process handles. `FOR UPDATE SKIP LOCKED` lets several
 * processes share the queue on Postgres; PGlite runs one connection, where it is simply a lock.
 */
async function claim(db: Database, limit: number, workerId: string, kinds: string[]): Promise<Job[]> {
  const due = db
    .select({ id: job.id })
    .from(job)
    .where(
      and(
        inArray(job.kind, kinds),
        isNull(job.failedAt),
        lte(job.runAt, sql`now()`),
        lt(job.attempts, job.maxAttempts),
        or(isNull(job.lockedAt), lt(job.lockedAt, staleBefore())),
      ),
    )
    .orderBy(asc(job.runAt))
    .limit(limit)
    .for("update", { skipLocked: true });
  return db
    .update(job)
    .set({ lockedAt: new Date(), lockedBy: workerId, attempts: sql`${job.attempts} + 1` })
    .where(inArray(job.id, due))
    .returning();
}

/** Jobs whose worker died on their last attempt: nobody will retry them, so they fail. */
async function failAbandoned(db: Database): Promise<void> {
  await db
    .update(job)
    .set({
      failedAt: new Date(),
      lockedAt: null,
      lockedBy: null,
      lastError: "The worker stopped while running it.",
    })
    .where(
      and(
        isNull(job.failedAt),
        isNotNull(job.lockedAt),
        lt(job.lockedAt, staleBefore()),
        gte(job.attempts, job.maxAttempts),
      ),
    );
}

const mine = (row: Job) => and(eq(job.id, row.id), eq(job.lockedBy, row.lockedBy ?? ""));

async function finish(db: Database, row: Job, error: unknown): Promise<"succeeded" | "retried" | "failed"> {
  if (error === undefined) {
    await db.delete(job).where(mine(row));
    return "succeeded";
  }
  const message = (error instanceof Error ? error.message : (JSON.stringify(error) ?? "Job failed.")).slice(
    0,
    2000,
  );
  const permanent = error instanceof PermanentJobError || row.attempts >= row.maxAttempts;
  await db
    .update(job)
    .set(
      permanent
        ? { lockedAt: null, lockedBy: null, lastError: message, failedAt: new Date() }
        : {
            lockedAt: null,
            lockedBy: null,
            lastError: message,
            runAt: new Date(Date.now() + backoffMs(row.attempts)),
          },
    )
    .where(mine(row));
  if (permanent) console.warn(`[octavo] job ${row.kind} ${row.id} failed: ${message}`);
  return permanent ? "failed" : "retried";
}

export type RunCounts = { claimed: number; succeeded: number; retried: number; failed: number };

export type RunOptions = {
  /** Most jobs to run in this call. */
  limit?: number;
  /** Stop claiming new jobs after this moment. */
  deadline?: number;
  workerId?: string;
};

const BATCH = 5;

/** Runs due jobs one after another until none are due, `limit` is reached or `deadline` passes. */
export async function runDueJobs(db: Database, options: RunOptions = {}): Promise<RunCounts> {
  const counts: RunCounts = { claimed: 0, succeeded: 0, retried: 0, failed: 0 };
  const limit = options.limit ?? 50;
  const deadline = options.deadline ?? Number.POSITIVE_INFINITY;
  const workerId = options.workerId ?? `w-${randomUUID().slice(0, 8)}`;
  const kinds = registeredJobKinds();
  if (!kinds.length) return counts;
  await failAbandoned(db);

  while (counts.claimed < limit && Date.now() < deadline) {
    const batch = await claim(db, Math.min(BATCH, limit - counts.claimed), workerId, kinds);
    if (!batch.length) break;
    counts.claimed += batch.length;
    for (const [i, row] of batch.entries()) {
      if (Date.now() >= deadline) {
        // Out of time: hand the rest back untouched (the claim's attempt is not counted).
        const rest = batch.slice(i);
        await db
          .update(job)
          .set({ lockedAt: null, lockedBy: null, attempts: sql`${job.attempts} - 1` })
          .where(
            and(
              inArray(
                job.id,
                rest.map((r) => r.id),
              ),
              eq(job.lockedBy, workerId),
            ),
          );
        counts.claimed -= rest.length;
        return counts;
      }
      const handler = handlers.get(row.kind);
      let error: unknown;
      try {
        if (!handler) throw new Error(`No handler for job kind "${row.kind}".`);
        await handler(row.payload, { db, job: row });
      } catch (e) {
        error = e ?? new Error("Job failed.");
      }
      counts[await finish(db, row, error)]++;
    }
  }
  return counts;
}

/** Jobs that are due now and not running, for status displays and tests. */
export async function countDueJobs(db: Database): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(job)
    .where(and(isNull(job.failedAt), isNull(job.lockedAt), lte(job.runAt, sql`now()`)));
  return row?.n ?? 0;
}
