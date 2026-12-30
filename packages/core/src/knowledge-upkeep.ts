import type { Database } from "@octavo/db";
import { pruneGaps } from "./gaps.ts";
import { enqueue, registerJobHandler } from "./jobs/queue.ts";
import { remindDueReviews } from "./reviews.ts";

/** Once a day: remind people of pages to check again, and drop questions nobody asked for a year. */
export const KNOWLEDGE_UPKEEP_JOB = "knowledge.upkeep";
/** Same hour as the memory retention run, so one daily cron call covers both. */
const RUN_HOUR_UTC = 3;
const DAY_MS = 86_400_000;

const nextRun = (from: Date) => {
  const next = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), RUN_HOUR_UTC);
  return new Date(next > from.getTime() ? next : next + DAY_MS);
};

/** Queues the next run; the key names the day, so a running job does not swallow its successor. */
export async function scheduleKnowledgeUpkeep(db: Database, from: Date = new Date()): Promise<void> {
  const runAt = nextRun(from);
  await enqueue(db, {
    kind: KNOWLEDGE_UPKEEP_JOB,
    runAt,
    dedupeKey: `${KNOWLEDGE_UPKEEP_JOB}:${runAt.toISOString().slice(0, 10)}`,
    maxAttempts: 3,
  });
}

registerJobHandler(KNOWLEDGE_UPKEEP_JOB, async (_payload, { db }) => {
  try {
    const reminded = await remindDueReviews(db);
    const pruned = await pruneGaps(db);
    if (reminded || pruned) console.info("[octavo] knowledge upkeep", { reminded, pruned });
  } finally {
    await scheduleKnowledgeUpkeep(db);
  }
});
