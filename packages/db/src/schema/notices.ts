import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { createdAt, id, updatedAt } from "./types.ts";

/**
 * A notice in a person's Inbox, next to proposals. One row per `key` (e.g. one per AI client and day for
 * memory activity) that is updated in place: `count` goes up and it becomes unread again. Counts only,
 * never content.
 */
export const inboxNotice = pgTable(
  "inbox_notice",
  {
    id: id(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** e.g. `memory.activity`; text so new kinds need no migration. */
    kind: text().notNull(),
    key: text().notNull(),
    count: integer().notNull().default(0),
    data: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    readAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("inbox_notice_key_idx").on(t.organizationId, t.userId, t.key),
    index("inbox_notice_user_idx").on(t.organizationId, t.userId, t.updatedAt),
  ],
);
