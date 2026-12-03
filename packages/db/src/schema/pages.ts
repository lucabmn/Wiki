import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { space } from "./spaces.ts";
import { createdAt, id, updatedAt } from "./types.ts";

/** A Tiptap/ProseMirror document node as stored in `page.content`. */
export type TiptapNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TiptapNode[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
};

export const pageStatus = pgEnum("page_status", ["draft", "published"]);

export const page = pgTable(
  "page",
  {
    id: id(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    spaceId: text()
      .notNull()
      .references(() => space.id, { onDelete: "cascade" }),
    parentId: text().references((): AnyPgColumn => page.id, { onDelete: "cascade" }),
    title: text().notNull().default(""),
    slug: text().notNull(),
    icon: text(),
    content: jsonb().$type<TiptapNode>().notNull(),
    contentMarkdown: text().notNull().default(""),
    excerpt: text().notNull().default(""),
    position: text().notNull(),
    status: pageStatus().notNull().default("published"),
    version: integer().notNull().default(1),
    /** An AI memory entry; only ever true in a personal space. */
    isMemory: boolean().notNull().default(false),
    /** The client that created / last changed the page, e.g. "Claude" or an API key name; null in the app. */
    createdVia: text(),
    updatedVia: text(),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    updatedBy: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    publishedAt: timestamp({ withTimezone: true }),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index("page_space_parent_idx").on(t.spaceId, t.parentId, t.position),
    index("page_org_updated_idx").on(t.organizationId, t.updatedAt),
    index("page_memory_idx")
      .on(t.spaceId, t.updatedAt)
      .where(sql`${t.isMemory}`),
  ],
);

export const pageVersion = pgTable(
  "page_version",
  {
    id: id(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    version: integer().notNull(),
    title: text().notNull(),
    content: jsonb().$type<TiptapNode>().notNull(),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    /** The client that wrote this state (see `page.updatedVia`). */
    via: text(),
    createdAt: createdAt(),
  },
  (t) => [index("page_version_page_idx").on(t.pageId, t.version)],
);

/** Internal links (`/pages/<id>` hrefs) of each page's current content. Reads filter both ends by access. */
export const pageLink = pgTable(
  "page_link",
  {
    sourcePageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    targetPageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.sourcePageId, t.targetPageId] }),
    index("page_link_target_idx").on(t.targetPageId),
  ],
);
