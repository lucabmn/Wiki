export type EmbedKind = "query" | "passage";

export type EmbeddingProviderName = "local" | "openai" | "none" | (string & {});

/** One interface for every backend. Vectors come back L2-normalised, `dimensions` long, in input order. */
export interface EmbeddingProvider {
  readonly name: EmbeddingProviderName;
  readonly model: string;
  readonly dimensions: number;
  /** Loads models or checks the endpoint; may take a while the first time. Throws when unusable. */
  init?(): Promise<void>;
  embed(texts: string[], kind: EmbedKind): Promise<number[][]>;
}

export type EmbedderStatus = {
  provider: EmbeddingProviderName;
  model: string | null;
  dimensions: number | null;
  /** disabled = keyword-only by configuration; degraded = configured but failed to start. */
  state: "disabled" | "loading" | "ready" | "degraded";
  error: string | null;
};

/** After a failed start, try again on demand no sooner than this. */
const RETRY_AFTER_MS = 10 * 60 * 1000;

export type EmbeddingConfig = {
  name: EmbeddingProviderName;
  model: string | null;
  dimensions: number | null;
};

type Runtime = {
  config: EmbeddingConfig;
  provider: EmbeddingProvider | null;
  factory: () => EmbeddingProvider | null;
  init: Promise<boolean> | null;
  state: EmbedderStatus["state"];
  error: string | null;
  failedAt: number;
};

// One runtime per process (survives Vite's SSR module reloads in dev).
const store = globalThis as typeof globalThis & { __octavoEmbedder?: Runtime };

function runtime(): Runtime {
  store.__octavoEmbedder ??= {
    config: { name: "none", model: null, dimensions: null },
    provider: null,
    factory: () => null,
    init: null,
    state: "disabled",
    error: null,
    failedAt: 0,
  };
  return store.__octavoEmbedder;
}

/**
 * Installs the provider factory (called once at boot from the configured env, or by tests with a fake).
 * `null` from the factory means keyword-only search by configuration.
 */
export function configureEmbeddings(config: EmbeddingConfig, factory: () => EmbeddingProvider | null): void {
  const rt = runtime();
  rt.config = config;
  rt.factory = factory;
  rt.provider = null;
  rt.init = null;
  rt.error = null;
  rt.failedAt = 0;
  rt.state = "loading";
  try {
    rt.provider = factory();
    if (!rt.provider) rt.state = "disabled";
  } catch (error) {
    fail(rt, error);
  }
}

function fail(rt: Runtime, error: unknown) {
  rt.state = "degraded";
  rt.error = error instanceof Error ? error.message : String(error);
  rt.failedAt = Date.now();
  console.warn(
    `[octavo] search: embeddings unavailable (${rt.error}). Search runs keyword-only until this is fixed.`,
  );
}

function start(rt: Runtime): Promise<boolean> {
  if (rt.init) return rt.init;
  const provider = rt.provider;
  if (!provider) return Promise.resolve(false);
  if (!provider.init) {
    rt.state = "ready";
    rt.init = Promise.resolve(true);
    return rt.init;
  }
  rt.state = "loading";
  rt.init = (async () => {
    try {
      await provider.init?.();
      rt.state = "ready";
      rt.error = null;
      return true;
    } catch (error) {
      fail(rt, error);
      return false;
    }
  })();
  return rt.init;
}

/**
 * The provider when it is usable. `wait: false` (queries) never blocks on a model that is still loading:
 * it starts loading in the background and returns null so the caller can fall back to keyword search.
 */
export async function getEmbedder({ wait }: { wait: boolean }): Promise<EmbeddingProvider | null> {
  const rt = runtime();
  if (rt.state === "disabled") return null;
  if (rt.state === "degraded") {
    if (Date.now() - rt.failedAt < RETRY_AFTER_MS) return null;
    rt.init = null;
    if (!rt.provider) {
      try {
        rt.provider = rt.factory();
      } catch (error) {
        fail(rt, error);
        return null;
      }
    }
  }
  const pending = start(rt);
  if (rt.state === "ready") return rt.provider;
  if (!wait) return null;
  return (await pending) ? rt.provider : null;
}

/** Marks a provider that failed at runtime (e.g. endpoint down) so queries stop waiting on it for a while. */
export function reportEmbedderFailure(error: unknown): void {
  const rt = runtime();
  if (rt.state === "ready") {
    rt.init = null;
    fail(rt, error);
  }
}

export function embedderStatus(): EmbedderStatus {
  const rt = runtime();
  return {
    provider: rt.provider?.name ?? rt.config.name,
    model: rt.provider?.model ?? rt.config.model,
    dimensions: rt.provider?.dimensions ?? rt.config.dimensions,
    state: rt.state,
    error: rt.error,
  };
}

/** Scales a vector to unit length (cosine distance then equals 1 - dot product). */
export function normalize(vector: number[]): number[] {
  const norm = Math.sqrt(vector.reduce((sum, x) => sum + x * x, 0));
  return norm > 0 ? vector.map((x) => x / norm) : vector;
}
