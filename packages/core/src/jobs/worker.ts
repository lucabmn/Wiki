import { randomUUID } from "node:crypto";
import type { Database } from "@octavo/db";
import { type RunCounts, runDueJobs, setJobWakeHook, takeEnqueuedCount } from "./queue.ts";

const IDLE_POLL_MS = 2_000;
const ROUND_LIMIT = 10;

export type JobWorker = {
  /** Runs due jobs now until none are left or `maxMs` passed (serverless: call it in `waitUntil`). */
  drain: (maxMs?: number) => Promise<RunCounts>;
  /** Like `drain`, but only when this process queued something since the last drain. */
  drainIfQueued: (maxMs?: number) => Promise<RunCounts | null>;
  stop: () => Promise<void>;
};

const store = globalThis as typeof globalThis & { __octavoJobWorker?: JobWorker };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const empty = (): RunCounts => ({ claimed: 0, succeeded: 0, retried: 0, failed: 0 });
const add = (a: RunCounts, b: RunCounts): RunCounts => ({
  claimed: a.claimed + b.claimed,
  succeeded: a.succeeded + b.succeeded,
  retried: a.retried + b.retried,
  failed: a.failed + b.failed,
});

/**
 * The job worker of this process. With `loop` (long-running servers) it polls the queue and wakes up when
 * this process enqueues; without it (serverless) it only runs when `drain` is called or `/api/cron` fires.
 * One per process; calling it again returns the running worker.
 */
export function startJobWorker(db: Database, options: { loop?: boolean } = {}): JobWorker {
  if (store.__octavoJobWorker) return store.__octavoJobWorker;
  const loop = options.loop ?? true;
  const workerId = `w-${randomUUID().slice(0, 8)}`;
  let running = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let current: Promise<RunCounts> = Promise.resolve(empty());
  let inRound = false;

  const round = async (deadline?: number): Promise<RunCounts> => {
    inRound = true;
    try {
      return await runDueJobs(db, { limit: ROUND_LIMIT, workerId, deadline });
    } catch (error) {
      console.warn(`[octavo] job worker: ${error instanceof Error ? error.message : String(error)}`);
      return empty();
    } finally {
      inRound = false;
    }
  };

  const schedule = (ms: number) => {
    if (!running || !loop) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(tick, ms);
    // The worker never keeps the process alive on its own.
    timer.unref?.();
  };
  const tick = () => {
    timer = null;
    current = round().then((counts) => {
      schedule(counts.claimed > 0 ? 0 : IDLE_POLL_MS);
      return counts;
    });
  };

  if (loop) {
    setJobWakeHook(() => {
      if (!inRound) schedule(0);
    });
    tick();
  }

  const worker: JobWorker = {
    async drain(maxMs = 20_000) {
      const deadline = Date.now() + maxMs;
      let total = empty();
      // Let a round in flight finish first, so jobs are never run twice by this process.
      await Promise.race([current, sleep(Math.max(0, deadline - Date.now()))]);
      while (running && Date.now() < deadline) {
        const p = round(deadline);
        current = p;
        const counts = await p;
        total = add(total, counts);
        if (counts.claimed === 0) break;
      }
      return total;
    },
    async drainIfQueued(maxMs) {
      if (takeEnqueuedCount() === 0) return null;
      return worker.drain(maxMs);
    },
    async stop() {
      running = false;
      if (timer) clearTimeout(timer);
      setJobWakeHook(undefined);
      await current;
      if (store.__octavoJobWorker === worker) store.__octavoJobWorker = undefined;
    },
  };
  store.__octavoJobWorker = worker;
  return worker;
}
