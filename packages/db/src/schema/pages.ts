import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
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
import { space, subjectType } from "./spaces.ts";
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

/** What a memory entry is about; labels and the descriptions the AI reads live in core `memory-kinds.ts`. */
export const MEMORY_KINDS = [
  "preference",
  "fact",
  "decision",
  "status",
  "pitfall",
  "howto",
  "handoff",
] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
export const memoryKind = pgEnum("memory_kind", MEMORY_KINDS);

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
    /** Memory entries only (null otherwise, or untyped). */
    memoryKind: memoryKind(),
    /** When an AI client last read the memory entry in full, and how often; never touches `updatedAt`. */
    memoryReadAt: timestamp({ withTimezone: true }),
    memoryReadCount: integer().notNull().default(0),
    /** Memory entries only: shown first in the AI's index. Set by the person in the app. */
    memoryPinned: boolean().notNull().default(false),
    /** Memory entries only: the person still sees it; for every AI caller it does not exist. */
    hiddenFromAi: boolean().notNull().default(false),
    /** Memory entries only: up to five short, lower-case tags. */
    memoryTags: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Memory entries only: hidden from AI from then on, and moved to the trash by the retention job. */
    expiresAt: timestamp({ withTimezone: true }),
    /** The client that created / last changed the page, e.g. "Claude" or an API key name; null in the app. */
    createdVia: text(),
    updatedVia: text(),
    /**
     * The last AI client that wrote the page, and when. Unlike `updatedVia` it survives later edits by the
     * person, so AI-written content stays recognisable ("created via Claude, edited by Mara").
     */
    aiEditedVia: text(),
    aiEditedAt: timestamp({ withTimezone: true }),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    updatedBy: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    publishedAt: timestamp({ withTimezone: true }),
    deletedAt: timestamp({ withTimezone: true }),
    /**
     * Any change to the row, also bookkeeping that keeps `updatedAt` (kind, pin, tags, AI reads, trash). The
     * memory change signal reads it.
     */
    changedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("page_space_parent_idx").on(t.spaceId, t.parentId, t.position),
    index("page_org_updated_idx").on(t.organizationId, t.updatedAt),
    index("page_parent_idx").on(t.parentId),
    index("page_memory_idx")
      .on(t.spaceId, t.updatedAt)
      .where(sql`${t.isMemory}`),
    // The memory timeline walks entries by creation time.
    index("page_memory_created_idx")
      .on(t.spaceId, t.createdAt, t.id)
      .where(sql`${t.isMemory}`),
    // The change signal the memory screen polls: newest change per private space.
    index("page_memory_changed_idx")
      .on(t.spaceId, t.changedAt)
      .where(sql`${t.isMemory}`),
    // A page that stops being a memory must not keep a kind.
    check("page_memory_kind_check", sql`${t.memoryKind} is null or ${t.isMemory}`),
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

export const pageRestrictionKind = pgEnum("page_restriction_kind", ["view", "edit"]);
export type PageRestrictionKind = (typeof pageRestrictionKind.enumValues)[number];

/**
 * Narrows who may view or edit a page and all its subpages: with `view` entries only the listed people and
 * groups see it, with `edit` entries only they may change it. Restrictions of ancestors apply as well.
 */
export const pageRestriction = pgTable(
  "page_restriction",
  {
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: pageRestrictionKind().notNull(),
    subjectType: subjectType().notNull(),
    subjectId: text().notNull(),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.pageId, t.kind, t.subjectType, t.subjectId] }),
    index("page_restriction_org_idx").on(t.organizationId, t.kind),
  ],
);
