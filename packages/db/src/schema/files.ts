import { index, integer, pgTable, text } from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { page } from "./pages.ts";
import { createdAt, id } from "./types.ts";

export const file = pgTable(
  "file",
  {
    id: id(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    uploaderId: text().references(() => user.id, { onDelete: "set null" }),
    // Cascade: a file row without a page would be readable by every member, which must never happen to private notes.
    pageId: text().references(() => page.id, { onDelete: "cascade" }),
    name: text().notNull(),
    mimeType: text().notNull(),
    size: integer().notNull(),
    storageKey: text().notNull().unique(),
    width: integer(),
    height: integer(),
    sha256: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("file_org_idx").on(t.organizationId), index("file_page_idx").on(t.pageId)],
);
