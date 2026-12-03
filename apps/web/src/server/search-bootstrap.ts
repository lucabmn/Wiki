import type { SearchWorker } from "@octavo/core/search/indexer";
import { startSearch } from "@octavo/core/search/runtime";
import type { Database } from "@octavo/db";
import { env } from "@octavo/env";

/**
 * Search for this process: indexes (full-text, trigram, HNSW for the configured dimension), the embedding
 * provider (loaded in the background) and the in-process indexing worker.
 */
export function bootstrapSearch(db: Database): Promise<SearchWorker> {
  return startSearch(db, { ...env, dimensionsExplicit: Boolean(process.env.EMBEDDING_DIMENSIONS) });
}
