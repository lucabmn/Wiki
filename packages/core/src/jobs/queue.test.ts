import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { job } from "@octavo/db/schema";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  backoffMs,
  enqueue,
  PermanentJobError,
  registerJobHandler,
  runDueJobs,
  STALE_LOCK_MS,
} from "./queue.ts";
import { startJobWorker } from "./worker.ts";

let handle: DatabaseHandle;
const seen: unknown[] = [];
let failuresLeft = 0;

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  registerJobHandler<{ n: number }>("test.ok", async (payload) => {
    seen.push(payload.n);
  });
  registerJobHandler("test.flaky", async () => {
    if (failuresLeft-- > 0) throw new Error("temporary");
  });
  registerJobHandler("test.broken", async () => {
    throw new PermanentJobError("bad payload");
  });
  registerJobHandler("test.slow", async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

beforeEach(async () => {
  seen.length = 0;
  await handle.db.delete(job);
});

describe("job queue", () => {
  it("runs due jobs and deletes them", async () => {
    const { db } = handle;
    await enqueue(db, { kind: "test.ok", payload: { n: 1 } });
    await enqueue(db, { kind: "test.ok", payload: { n: 2 } });
    const counts = await runDueJobs(db);
    expect(counts).toEqual({ claimed: 2, succeeded: 2, retried: 0, failed: 0 });
    expect(seen.toSorted((a, b) => Number(a) - Number(b))).toEqual([1, 2]);
    expect(await db.select().from(job)).toHaveLength(0);
  });

  it("leaves future jobs and unknown kinds alone", async () => {
    const { db } = handle;
    await enqueue(db, { kind: "test.ok", payload: { n: 3 }, runAt: new Date(Date.now() + 60_000) });
    await enqueue(db, { kind: "someone.else", payload: {} });
    expect((await runDueJobs(db)).claimed).toBe(0);
    expect(await db.select().from(job)).toHaveLength(2);
  });

  it("drops a second job with the same dedupe key while the first waits", async () => {
    const { db } = handle;
    const first = await enqueue(db, { kind: "test.ok", payload: { n: 1 }, dedupeKey: "k1" });
    const second = await enqueue(db, { kind: "test.ok", payload: { n: 2 }, dedupeKey: "k1" });
    expect(first).toBeTruthy();
    expect(second).toBeNull();
    await runDueJobs(db);
    expect(seen).toEqual([1]);
    // Once done, the key is free again.
    expect(await enqueue(db, { kind: "test.ok", payload: { n: 3 }, dedupeKey: "k1" })).toBeTruthy();
  });

  it("retries with exponential backoff, then succeeds", async () => {
    const { db } = handle;
    failuresLeft = 1;
    const id = (await enqueue(db, { kind: "test.flaky" })) ?? "";
    const first = await runDueJobs(db);
    expect(first.retried).toBe(1);
    const [row] = await db.select().from(job).where(eq(job.id, id));
    expect(row?.attempts).toBe(1);
    expect(row?.lastError).toBe("temporary");
    expect(row?.lockedAt).toBeNull();
    const delay = (row?.runAt.getTime() ?? 0) - Date.now();
    expect(delay).toBeGreaterThan(backoffMs(1) - 2_000);
    expect(delay).toBeLessThanOrEqual(backoffMs(1));
    // Not due yet.
    expect((await runDueJobs(db)).claimed).toBe(0);
    await db.update(job).set({ runAt: new Date() }).where(eq(job.id, id));
    expect((await runDueJobs(db)).succeeded).toBe(1);
    expect(backoffMs(2)).toBe(backoffMs(1) * 4);
    expect(backoffMs(20)).toBe(60 * 60 * 1000);
  });

  it("fails a job after its last attempt and keeps it for inspection", async () => {
    const { db } = handle;
    failuresLeft = 10;
    const id = (await enqueue(db, { kind: "test.flaky", maxAttempts: 2 })) ?? "";
    await runDueJobs(db);
    await db.update(job).set({ runAt: new Date() }).where(eq(job.id, id));
    const counts = await runDueJobs(db);
    expect(counts.failed).toBe(1);
    const [row] = await db.select().from(job).where(eq(job.id, id));
    expect(row?.failedAt).toBeInstanceOf(Date);
    expect(row?.attempts).toBe(2);
    // Never claimed again.
    expect((await runDueJobs(db)).claimed).toBe(0);
  });

  it("fails at once on a permanent error, and a failed job does not block its dedupe key", async () => {
    const { db } = handle;
    await enqueue(db, { kind: "test.broken", dedupeKey: "b1" });
    expect((await runDueJobs(db)).failed).toBe(1);
    const again = await enqueue(db, { kind: "test.ok", payload: { n: 9 }, dedupeKey: "b1" });
    expect(again).toBeTruthy();
    await runDueJobs(db);
    expect(seen).toEqual([9]);
  });

  it("recovers jobs whose worker died", async () => {
    const { db } = handle;
    const id = (await enqueue(db, { kind: "test.ok", payload: { n: 5 } })) ?? "";
    // Locked by a worker that never finished, longer ago than the stale timeout.
    await db
      .update(job)
      .set({ lockedAt: new Date(Date.now() - STALE_LOCK_MS - 1000), lockedBy: "dead", attempts: 1 })
      .where(eq(job.id, id));
    // A fresh lock is respected.
    const other = (await enqueue(db, { kind: "test.ok", payload: { n: 6 } })) ?? "";
    await db.update(job).set({ lockedAt: new Date(), lockedBy: "alive" }).where(eq(job.id, other));
    const counts = await runDueJobs(db);
    expect(counts.succeeded).toBe(1);
    expect(seen).toEqual([5]);
  });

  it("fails abandoned jobs that were on their last attempt", async () => {
    const { db } = handle;
    const id = (await enqueue(db, { kind: "test.ok", payload: { n: 7 }, maxAttempts: 1 })) ?? "";
    await db
      .update(job)
      .set({ lockedAt: new Date(Date.now() - STALE_LOCK_MS - 1000), lockedBy: "dead", attempts: 1 })
      .where(eq(job.id, id));
    await runDueJobs(db);
    const [row] = await db.select().from(job).where(eq(job.id, id));
    expect(row?.failedAt).toBeInstanceOf(Date);
    expect(seen).toEqual([]);
  });

  it("stops at the deadline and hands unstarted jobs back", async () => {
    const { db } = handle;
    for (let i = 0; i < 4; i++) await enqueue(db, { kind: "test.slow" });
    const counts = await runDueJobs(db, { deadline: Date.now() + 90 });
    expect(counts.succeeded).toBeGreaterThanOrEqual(1);
    expect(counts.succeeded).toBeLessThan(4);
    const rest = await db.select().from(job);
    expect(rest).toHaveLength(4 - counts.succeeded);
    expect(rest.every((r) => r.lockedAt === null && r.attempts === 0)).toBe(true);
  });

  it("claims with FOR UPDATE SKIP LOCKED on PGlite", async () => {
    const { db } = handle;
    await enqueue(db, { kind: "test.ok", payload: { n: 1 } });
    const rows = await db.execute(
      sql`select id from job where locked_at is null order by run_at limit 1 for update skip locked`,
    );
    expect((rows as unknown as { rows: unknown[] }).rows).toHaveLength(1);
  });

  it("drains through the worker without a loop (serverless)", async () => {
    const { db } = handle;
    const worker = startJobWorker(db, { loop: false });
    try {
      await enqueue(db, { kind: "test.ok", payload: { n: 11 } });
      await enqueue(db, { kind: "test.ok", payload: { n: 12 } });
      const counts = await worker.drainIfQueued(5_000);
      expect(counts?.succeeded).toBe(2);
      expect(seen.toSorted((a, b) => Number(a) - Number(b))).toEqual([11, 12]);
      // Nothing queued since: no database round trip.
      expect(await worker.drainIfQueued()).toBeNull();
    } finally {
      await worker.stop();
    }
  });

  it("picks up new work in the loop when woken", async () => {
    const { db } = handle;
    const worker = startJobWorker(db);
    try {
      await enqueue(db, { kind: "test.ok", payload: { n: 21 } });
      for (let i = 0; i < 100 && !seen.length; i++) await new Promise((r) => setTimeout(r, 20));
      expect(seen).toEqual([21]);
    } finally {
      await worker.stop();
    }
  });
});
