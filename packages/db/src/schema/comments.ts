import { type AnyPgColumn, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { page } from "./pages.ts";
import { createdAt, id, updatedAt } from "./types.ts";

export const comment = pgTable(
  "comment",
  {
    id: id(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    authorId: text().references(() => user.id, { onDelete: "set null" }),
    parentId: text().references((): AnyPgColumn => comment.id, { onDelete: "cascade" }),
    body: text().notNull(),
    resolvedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("comment_page_idx").on(t.pageId, t.createdAt)],
);
