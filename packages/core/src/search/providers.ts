import type { FeatureExtractionPipeline } from "@huggingface/transformers";
import { type EmbeddingConfig, type EmbeddingProvider, type EmbedKind, normalize } from "./embeddings.ts";

const LOCAL_BATCH = 16;
const REMOTE_BATCH = 64;
const REMOTE_TIMEOUT_MS = 30_000;
const REMOTE_ATTEMPTS = 4;

/** e5 models were trained with these prefixes; leaving them out costs a lot of retrieval quality. */
const e5Prefix = (model: string, kind: EmbedKind) => (/e5/i.test(model) ? `${kind}: ` : "");

function batches<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * In-process model via transformers.js (ONNX runtime). Nothing leaves the host. The model is downloaded
 * once into `cacheDir` and loaded lazily on first use.
 */
export function localProvider(options: {
  model: string;
  dimensions: number;
  cacheDir: string;
}): EmbeddingProvider {
  let pipe: Promise<FeatureExtractionPipeline> | null = null;
  const load = () => {
    pipe ??= (async () => {
      const { env, pipeline } = await import("@huggingface/transformers");
      env.cacheDir = options.cacheDir;
      return pipeline("feature-extraction", options.model, { dtype: "q8" });
    })().catch((error: unknown) => {
      pipe = null;
      throw error;
    });
    return pipe;
  };
  return {
    name: "local",
    model: options.model,
    dimensions: options.dimensions,
    async init() {
      const extractor = await load();
      const [probe] = (
        await extractor(["query: ok"], { pooling: "mean", normalize: true })
      ).tolist() as number[][];
      if (probe?.length !== options.dimensions) {
        throw new Error(
          `${options.model} returns ${probe?.length ?? 0} dimensions, but EMBEDDING_DIMENSIONS is ${options.dimensions}`,
        );
      }
    },
    async embed(texts, kind) {
      const extractor = await load();
      const prefix = e5Prefix(options.model, kind);
      const out: number[][] = [];
      for (const batch of batches(texts, LOCAL_BATCH)) {
        const tensor = await extractor(
          batch.map((t) => prefix + t),
          { pooling: "mean", normalize: true },
        );
        out.push(...(tensor.tolist() as number[][]));
      }
      return out;
    },
  };
}

type EmbeddingsResponse = { data?: Array<{ index: number; embedding: number[] }> };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Any OpenAI-compatible `/embeddings` endpoint (OpenAI, Azure OpenAI, Mistral, Ollama, vLLM, …). */
export function openAiProvider(options: {
  baseUrl: string;
  apiKey?: string | undefined;
  model: string;
  dimensions: number;
  /** Send `dimensions` in the request (only models that support shortening accept it). */
  requestDimensions: boolean;
}): EmbeddingProvider {
  const url = `${options.baseUrl.replace(/\/+$/, "")}/embeddings`;

  async function request(input: string[]): Promise<number[][]> {
    let lastError: unknown;
    for (let attempt = 0; attempt < REMOTE_ATTEMPTS; attempt++) {
      if (attempt) await sleep(500 * 2 ** (attempt - 1) + Math.random() * 250);
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(options.apiKey
              ? { authorization: `Bearer ${options.apiKey}`, "api-key": options.apiKey }
              : {}),
          },
          body: JSON.stringify({
            model: options.model,
            input,
            encoding_format: "float",
            ...(options.requestDimensions ? { dimensions: options.dimensions } : {}),
          }),
          signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
        });
        if (response.status === 429 || response.status >= 500) {
          lastError = new Error(`embedding endpoint answered ${response.status}`);
          const retryAfter = Number(response.headers.get("retry-after"));
          if (retryAfter > 0 && retryAfter <= 30) await sleep(retryAfter * 1000);
          continue;
        }
        if (!response.ok) {
          const detail = (await response.text()).slice(0, 200);
          throw Object.assign(new Error(`embedding endpoint answered ${response.status}: ${detail}`), {
            permanent: true,
          });
        }
        const body = (await response.json()) as EmbeddingsResponse;
        const rows = [...(body.data ?? [])].sort((a, b) => a.index - b.index).map((d) => d.embedding);
        if (rows.length !== input.length)
          throw new Error("embedding endpoint returned the wrong number of vectors");
        for (const row of rows) {
          if (row.length !== options.dimensions) {
            throw Object.assign(
              new Error(
                `${options.model} returns ${row.length} dimensions, but EMBEDDING_DIMENSIONS is ${options.dimensions}`,
              ),
              { permanent: true },
            );
          }
        }
        return rows.map(normalize);
      } catch (error) {
        if ((error as { permanent?: boolean }).permanent) throw error;
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  return {
    name: "openai",
    model: options.model,
    dimensions: options.dimensions,
    async init() {
      await request(["ok"]);
    },
    async embed(texts, kind) {
      const prefix = e5Prefix(options.model, kind);
      const out: number[][] = [];
      for (const batch of batches(texts, REMOTE_BATCH))
        out.push(...(await request(batch.map((t) => prefix + t))));
      return out;
    },
  };
}

export type EmbeddingEnv = {
  EMBEDDING_PROVIDER: "local" | "openai" | "none";
  EMBEDDING_MODEL?: string | undefined;
  EMBEDDING_DIMENSIONS: number;
  EMBEDDING_BASE_URL?: string | undefined;
  EMBEDDING_API_KEY?: string | undefined;
  EMBEDDING_CACHE_DIR: string;
};

export function embeddingConfigFromEnv(e: EmbeddingEnv): EmbeddingConfig {
  return e.EMBEDDING_PROVIDER === "none"
    ? { name: "none", model: null, dimensions: null }
    : { name: e.EMBEDDING_PROVIDER, model: e.EMBEDDING_MODEL ?? null, dimensions: e.EMBEDDING_DIMENSIONS };
}

/** Builds the configured provider; `null` for `none` (keyword-only search). */
export function providerFromEnv(e: EmbeddingEnv, rawDimensionsSet: boolean): EmbeddingProvider | null {
  if (e.EMBEDDING_PROVIDER === "none") return null;
  const model = e.EMBEDDING_MODEL;
  if (!model) throw new Error("EMBEDDING_MODEL is not set");
  if (e.EMBEDDING_PROVIDER === "local") {
    return localProvider({ model, dimensions: e.EMBEDDING_DIMENSIONS, cacheDir: e.EMBEDDING_CACHE_DIR });
  }
  if (!e.EMBEDDING_BASE_URL) throw new Error("EMBEDDING_BASE_URL is not set");
  return openAiProvider({
    baseUrl: e.EMBEDDING_BASE_URL,
    apiKey: e.EMBEDDING_API_KEY,
    model,
    dimensions: e.EMBEDDING_DIMENSIONS,
    requestDimensions: rawDimensionsSet && /text-embedding-3/i.test(model),
  });
}
