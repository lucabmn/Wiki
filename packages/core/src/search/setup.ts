import type { Database } from "@octavo/db";
import { sql } from "drizzle-orm";
import { TITLE_ORDINAL } from "./chunker.ts";

export type SearchCapabilities = {
  /** pg_trgm is installed: typo-tolerant title matching. */
  trigram: boolean;
  /** Dimensions that have an HNSW index. */
  vectorIndexDims: number[];
  /** pgvector >= 0.8: filtered HNSW scans keep searching until enough rows pass the filter. */
  iterativeScan: boolean;
};

const store = globalThis as typeof globalThis & { __octavoSearchCaps?: SearchCapabilities };

/** What `ensureSearchIndexes` found; queries fall back gracefully when a feature is missing. */
export function searchCapabilities(): SearchCapabilities {
  return store.__octavoSearchCaps ?? { trigram: false, vectorIndexDims: [], iterativeScan: false };
}

async function attempt(db: Database, statement: string, what: string): Promise<boolean> {
  try {
    await db.execute(sql.raw(statement));
    return true;
  } catch (error) {
    console.warn(
      `[octavo] search: could not create ${what}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  }
}

export const vectorIndexName = (dims: number) => `page_chunk_embedding_${dims}_idx`;
const titleVectorIndexName = (dims: number) => `page_chunk_title_embedding_${dims}_idx`;

async function pgvectorVersion(db: Database): Promise<[number, number]> {
  const result = (await db.execute(
    sql`select extversion from pg_extension where extname = 'vector'`,
  )) as unknown as {
    rows: Array<{ extversion?: string }>;
  };
  const [major = 0, minor = 0] = (result.rows[0]?.extversion ?? "0.0").split(".").map(Number);
  return [major, minor];
}

/**
 * Idempotent, run at boot. Full-text GIN on `page_chunk.tsv` (also in the migration), trigram index on page
 * titles for typo-tolerant title matches, and one HNSW expression index for the configured dimension.
 */
export async function ensureSearchIndexes(
  db: Database,
  options: { dimensions: number | null },
): Promise<SearchCapabilities> {
  const caps: SearchCapabilities = { trigram: false, vectorIndexDims: [], iterativeScan: false };
  await attempt(
    db,
    "CREATE INDEX IF NOT EXISTS page_chunk_tsv_idx ON page_chunk USING gin (tsv)",
    "the full-text index",
  );
  if (await attempt(db, "CREATE EXTENSION IF NOT EXISTS pg_trgm", "the pg_trgm extension")) {
    caps.trigram = await attempt(
      db,
      "CREATE INDEX IF NOT EXISTS page_title_trgm_idx ON page USING gin (lower(title) gin_trgm_ops)",
      "the title trigram index",
    );
  }
  const [major, minor] = await pgvectorVersion(db);
  caps.iterativeScan = major > 0 || minor >= 8;
  const dims = options.dimensions;
  // pgvector cannot HNSW-index more than 2000 dimensions; larger models fall back to an exact scan.
  if (dims && Number.isInteger(dims) && dims > 0 && dims <= 2000) {
    const ok = await attempt(
      db,
      `CREATE INDEX IF NOT EXISTS ${vectorIndexName(dims)} ON page_chunk ` +
        `USING hnsw ((embedding::vector(${dims})) vector_cosine_ops) WHERE embedding_dims = ${dims}`,
      `the HNSW index for ${dims} dimensions`,
    );
    if (ok) caps.vectorIndexDims.push(dims);
    // Title rows are a seventh of all rows: in the shared index a title search would walk past six chunks for
    // every title it keeps (40-65 ms at 30k chunks).
    await attempt(
      db,
      `CREATE INDEX IF NOT EXISTS ${titleVectorIndexName(dims)} ON page_chunk ` +
        `USING hnsw ((embedding::vector(${dims})) vector_cosine_ops) ` +
        `WHERE embedding_dims = ${dims} AND ordinal = ${TITLE_ORDINAL}`,
      `the HNSW index of titles for ${dims} dimensions`,
    );
  }
  store.__octavoSearchCaps = caps;
  return caps;
}
