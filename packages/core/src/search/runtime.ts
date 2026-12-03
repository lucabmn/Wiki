import type { Database } from "@octavo/db";
import { configureEmbeddings, getEmbedder } from "./embeddings.ts";
import { type SearchWorker, startSearchWorker } from "./indexer.ts";
import { embeddingConfigFromEnv, type EmbeddingEnv, providerFromEnv } from "./providers.ts";
import { configureReranker, getReranker, localReranker } from "./rerank.ts";
import { ensureSearchIndexes } from "./setup.ts";

export type SearchEnv = EmbeddingEnv & {
  dimensionsExplicit: boolean;
  SEARCH_RERANK: "local" | "off";
  SEARCH_RERANK_MODEL: string;
};

/** Installs the cross-encoder from the environment (`SEARCH_RERANK=local`), or turns reranking off. */
export function configureRerankerFromEnv(config: SearchEnv): void {
  const model = config.SEARCH_RERANK === "local" ? config.SEARCH_RERANK_MODEL : null;
  configureReranker(model, () =>
    model ? localReranker({ model, cacheDir: config.EMBEDDING_CACHE_DIR }) : null,
  );
}

/**
 * Boots search for this process: embedding provider and reranker (both lazy), indexes, and the indexing
 * worker. Never throws for model problems; search then runs keyword-only or unreranked and says so.
 */
export async function startSearch(db: Database, config: SearchEnv): Promise<SearchWorker> {
  const embedding = embeddingConfigFromEnv(config);
  configureEmbeddings(embedding, () => providerFromEnv(config, config.dimensionsExplicit));
  configureRerankerFromEnv(config);
  await ensureSearchIndexes(db, { dimensions: embedding.dimensions });
  // Start loading the models now so the first query does not have to wait for them.
  void getEmbedder({ wait: false });
  void getReranker({ wait: false });
  return startSearchWorker(db);
}
