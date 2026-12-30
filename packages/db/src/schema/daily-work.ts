import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { page, type TiptapNode } from "./pages.ts";
import { space } from "./spaces.ts";
import { createdAt, id, updatedAt } from "./types.ts";

/**
 * Checklist items of each page's current content that name a person or a date. The page stays the source of
 * truth: rows are rebuilt on every content write. Reads filter by page access.
 */
export const pageTask = pgTable(
  "page_task",
  {
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    /** Position among all checklist items of the page, in document order. */
    index: integer().notNull(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** The item's text without the person and the date. */
    text: text().notNull(),
    done: boolean().notNull().default(false),
    assigneeId: text().references(() => user.id, { onDelete: "set null" }),
    /** Calendar day, `2027-01-15`. */
    dueOn: date({ mode: "string" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.pageId, t.index] }),
    index("page_task_assignee_idx").on(t.organizationId, t.assigneeId, t.done, t.dueOn),
  ],
);

/** A read-only link to one page for people without an account. Only while the workspace allows it. */
export const pageShare = pgTable(
  "page_share",
  {
    pageId: text()
      .primaryKey()
      .references(() => page.id, { onDelete: "cascade" }),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    token: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("page_share_token_idx").on(t.token), index("page_share_org_idx").on(t.organizationId)],
);

/** A page outline people start new pages from. Without a space it is offered everywhere. */
export const pageTemplate = pgTable(
  "page_template",
  {
    id: id(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    spaceId: text().references(() => space.id, { onDelete: "cascade" }),
    name: text().notNull(),
    icon: text(),
    content: jsonb().$type<TiptapNode>().notNull(),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("page_template_org_idx").on(t.organizationId, t.spaceId)],
);

/** People are asked to confirm that they read a page, e.g. a policy. */
export const pageReadRequest = pgTable("page_read_request", {
  pageId: text()
    .primaryKey()
    .references(() => page.id, { onDelete: "cascade" }),
  organizationId: text()
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  /** `page.version` people confirm; asking again raises it, and older confirmations no longer count. */
  version: integer().notNull(),
  dueOn: date({ mode: "string" }),
  requestedBy: text().references(() => user.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Who is asked, and when they confirmed. */
export const pageReadReceipt = pgTable(
  "page_read_receipt",
  {
    pageId: text()
      .notNull()
      .references(() => pageReadRequest.pageId, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** The version they confirmed; null: still open. */
    version: integer(),
    readAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.pageId, t.userId] }),
    index("page_read_receipt_user_idx").on(t.organizationId, t.userId),
  ],
);
