import { index, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { user } from "./auth.ts";
import { page } from "./pages.ts";
import { createdAt } from "./types.ts";

export const favorite = pgTable(
  "favorite",
  {
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.pageId] })],
);

export const recentPage = pgTable(
  "recent_page",
  {
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    viewedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.pageId] }),
    index("recent_page_user_idx").on(t.userId, t.viewedAt),
  ],
);
