import { sql } from "drizzle-orm";
import { index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";
import { createdAt, id } from "./types.ts";

/**
 * Generic durable queue (agent runs, trigger polls, brain work), drained by the in-process worker or by
 * `/api/cron`. A finished job is deleted; one that used up its attempts stays with `failed_at` set.
 */
export const job = pgTable(
  "job",
  {
    id: id(),
    organizationId: text().references(() => organization.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    payload: jsonb().$type<unknown>().notNull().default({}),
    runAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    attempts: integer().notNull().default(0),
    maxAttempts: integer().notNull().default(5),
    lockedAt: timestamp({ withTimezone: true }),
    lockedBy: text(),
    lastError: text(),
    failedAt: timestamp({ withTimezone: true }),
    /** At most one queued or running job per key. */
    dedupeKey: text().unique("job_dedupe_key_unique"),
    createdAt: createdAt(),
  },
  (t) => [
    index("job_due_idx")
      .on(t.runAt)
      .where(sql`${t.lockedAt} is null and ${t.failedAt} is null`),
    index("job_kind_idx").on(t.kind),
  ],
);
