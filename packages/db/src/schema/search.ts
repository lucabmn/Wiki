import { sql } from "drizzle-orm";
import { index, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";
import { page } from "./pages.ts";
import { space } from "./spaces.ts";
import { createdAt, id, tsvector, vector } from "./types.ts";

/**
 * Search chunks. `embedding` has no fixed dimension; the HNSW index is an expression index
 * `((embedding::vector(N)) vector_cosine_ops) WHERE embedding_dims = N`, created at runtime
 * by the search module for the configured N.
 */
export const pageChunk = pgTable(
  "page_chunk",
  {
    id: id(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    spaceId: text()
      .notNull()
      .references(() => space.id, { onDelete: "cascade" }),
    ordinal: integer().notNull(),
    headingPath: text().notNull().default(""),
    content: text().notNull(),
    contentHash: text().notNull(),
    tokenCount: integer().notNull().default(0),
    embedding: vector(),
    embeddingModel: text(),
    embeddingDims: integer(),
    /** "de" or "en" when the chunk text is clearly one of them; the vector lane corrects for same-language bias. */
    language: text(),
    tsv: tsvector().generatedAlwaysAs(
      sql`to_tsvector('simple', coalesce(heading_path, '') || ' ' || coalesce(content, ''))`,
    ),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("page_chunk_page_ordinal_idx").on(t.pageId, t.ordinal),
    index("page_chunk_org_space_idx").on(t.organizationId, t.spaceId),
    index("page_chunk_tsv_idx").using("gin", t.tsv),
  ],
);

/** Durable re-index queue: one row per page waiting to be (re)chunked and embedded. */
export const searchJob = pgTable("search_job", {
  pageId: text()
    .primaryKey()
    .references(() => page.id, { onDelete: "cascade" }),
  reason: text().notNull(),
  queuedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  attempts: integer().notNull().default(0),
  lockedAt: timestamp({ withTimezone: true }),
  lastError: text(),
});
