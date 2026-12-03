import type { PreTrainedModel, PreTrainedTokenizer } from "@huggingface/transformers";

/** Scores how well each passage answers the query; higher is better (raw logits, not probabilities). */
export interface Reranker {
  readonly model: string;
  init?(): Promise<void>;
  score(query: string, passages: string[]): Promise<number[]>;
}

export type RerankerStatus = {
  model: string | null;
  state: "disabled" | "loading" | "ready" | "degraded";
  error: string | null;
};

/** Default cross-encoder: multilingual MiniLM trained on mMARCO (German and English among 14 languages). */
export const DEFAULT_RERANK_MODEL = "cross-encoder/mmarco-mMiniLMv2-L12-H384-v1";
/** Query and passage together; the passage is cut to fit. Longer costs latency, not much quality. */
const MAX_PAIR_TOKENS = 256;
const RETRY_AFTER_MS = 10 * 60 * 1000;

/**
 * Local cross-encoder via transformers.js. The cross-encoder repositories ship int8 ONNX files per CPU
 * family under their own names; fp32 is the fallback for anything else.
 */
export function localReranker(options: { model: string; cacheDir: string }): Reranker {
  let loaded: Promise<{ tokenizer: PreTrainedTokenizer; model: PreTrainedModel }> | null = null;
  const load = () => {
    loaded ??= (async () => {
      const { env, AutoModelForSequenceClassification, AutoTokenizer } =
        await import("@huggingface/transformers");
      env.cacheDir = options.cacheDir;
      const file =
        process.arch === "x64"
          ? "model_quint8_avx2"
          : process.arch === "arm64"
            ? "model_qint8_arm64"
            : "model";
      const [tokenizer, model] = await Promise.all([
        AutoTokenizer.from_pretrained(options.model),
        AutoModelForSequenceClassification.from_pretrained(options.model, {
          dtype: "fp32",
          model_file_name: file,
        }),
      ]);
      return { tokenizer, model };
    })().catch((error: unknown) => {
      loaded = null;
      throw error;
    });
    return loaded;
  };
  const score = async (query: string, passages: string[]) => {
    const { tokenizer, model } = await load();
    const inputs = tokenizer(
      passages.map(() => query),
      { text_pair: passages, padding: true, truncation: true, max_length: MAX_PAIR_TOKENS },
    );
    const { logits } = (await model(inputs)) as { logits: { data: ArrayLike<number> } };
    return Array.from(logits.data, Number);
  };
  return {
    model: options.model,
    async init() {
      await score("ok", ["ok"]);
    },
    score,
  };
}

type Runtime = {
  model: string | null;
  factory: () => Reranker | null;
  reranker: Reranker | null;
  init: Promise<boolean> | null;
  state: RerankerStatus["state"];
  error: string | null;
  failedAt: number;
};

// One runtime per process (survives Vite's SSR module reloads in dev).
const store = globalThis as typeof globalThis & { __octavoReranker?: Runtime };

function runtime(): Runtime {
  store.__octavoReranker ??= {
    model: null,
    factory: () => null,
    reranker: null,
    init: null,
    state: "disabled",
    error: null,
    failedAt: 0,
  };
  return store.__octavoReranker;
}

function fail(rt: Runtime, error: unknown) {
  rt.state = "degraded";
  rt.error = error instanceof Error ? error.message : String(error);
  rt.failedAt = Date.now();
  rt.init = null;
  console.warn(`[octavo] search: reranker unavailable (${rt.error}). Results keep the hybrid order.`);
}

/** Installs the reranker factory (boot or tests). `null` from the factory turns reranking off. */
export function configureReranker(model: string | null, factory: () => Reranker | null): void {
  const rt = runtime();
  Object.assign(rt, { model, factory, reranker: null, init: null, error: null, failedAt: 0 });
  try {
    rt.reranker = factory();
    rt.state = rt.reranker ? "loading" : "disabled";
  } catch (error) {
    fail(rt, error);
  }
}

/** The reranker when it is loaded. `wait: false` never blocks a query on a model that is still loading. */
export async function getReranker({ wait }: { wait: boolean }): Promise<Reranker | null> {
  const rt = runtime();
  if (rt.state === "disabled") return null;
  if (rt.state === "degraded" && Date.now() - rt.failedAt < RETRY_AFTER_MS) return null;
  const reranker = rt.reranker;
  if (!reranker) return null;
  if (rt.state === "ready") return reranker;
  rt.init ??= (async () => {
    rt.state = "loading";
    try {
      await reranker.init?.();
      rt.state = "ready";
      rt.error = null;
      return true;
    } catch (error) {
      fail(rt, error);
      return false;
    }
  })();
  if (!wait) return null;
  return (await rt.init) ? reranker : null;
}

/** A reranker that failed during a query is skipped for a while; the hybrid order stands meanwhile. */
export function reportRerankerFailure(error: unknown): void {
  const rt = runtime();
  if (rt.state === "ready") fail(rt, error);
}

export function rerankerStatus(): RerankerStatus {
  const rt = runtime();
  return { model: rt.model, state: rt.state, error: rt.error };
}
