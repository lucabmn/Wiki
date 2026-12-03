/**
 * Retrieval evaluation on the demo workspace with the configured embedding model.
 *
 *   node packages/core/src/search/eval.ts [--show] [--json=out.json] [--only=hybrid|keyword] [--dump=hits.json]
 *     [--alternatives[=1]]
 *
 * Seeds a fresh in-memory database (nothing on disk is touched), indexes it, and runs every case in
 * `eval-cases.ts` as the given user. Reports dev and held-out results separately, per category and per
 * language pair, for hybrid search and for keyword-only search (the degraded mode). `--show` lists the dev
 * cases that missed; held-out cases are only ever reported in aggregate. `--dump` writes the first 20 hits of
 * every case with their evidence, for calibrating the strength signal offline (on dev cases only).
 * `--alternatives` runs every mode a second time with the phrasings an AI caller would add
 * (`eval-alternatives.ts`; `=1` only the first of them, the translation).
 */
import { writeFileSync } from "node:fs";
import { createDatabase, runMigrations } from "@octavo/db";
import { member, user } from "@octavo/db/schema";
import { env } from "@octavo/env";
import { eq } from "drizzle-orm";
import type { StorageDriver } from "../files/storage.ts";
import { type Principal, principalFromSession } from "../principal.ts";
import { seedDemo } from "../seed/demo.ts";
import { configureEmbeddings, getEmbedder } from "./embeddings.ts";
import { ALTERNATIVES } from "./eval-alternatives.ts";
import { CASES, type EvalCase, type EvalUser, FORBIDDEN_FOR_MARA, splitOf } from "./eval-cases.ts";
import { searchWithMode } from "./index.ts";
import { RANKING } from "./query.ts";
import { maintainSearchTables, processSearchJobs, reindexAll } from "./indexer.ts";
import { embeddingConfigFromEnv, providerFromEnv } from "./providers.ts";
import { configureReranker, getReranker } from "./rerank.ts";
import { configureRerankerFromEnv } from "./runtime.ts";
import { ensureSearchIndexes } from "./setup.ts";
import type { SearchHit, SearchResult } from "./types.ts";

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [key = "", value = "true"] = a.replace(/^--/, "").split("=");
    return [key, value] as const;
  }),
);

// Ranking experiments without editing code: --ranking='{"vectorWeight":2}'
Object.assign(RANKING, JSON.parse(args.get("ranking") ?? "{}"));

const memoryStorage: StorageDriver = {
  kind: "fs",
  async put() {},
  async get() {
    return null;
  },
  async delete() {},
};

const handle = createDatabase("pglite://memory");
await runMigrations(handle);
const { db } = handle;
let started = Date.now();
await seedDemo(db, memoryStorage);
console.info(`Seeded the demo workspace in ${Date.now() - started} ms`);

async function principalOf(key: EvalUser): Promise<Principal> {
  const [row] = await db
    .select({ userId: user.id, organizationId: member.organizationId })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .where(eq(user.email, `${key}@fernhill.example`))
    .limit(1);
  if (!row) throw new Error(`Seed user ${key} is missing`);
  return principalFromSession(db, { userId: row.userId, activeOrganizationId: row.organizationId });
}
const principals = { mara: await principalOf("mara"), theo: await principalOf("theo") };

const config = embeddingConfigFromEnv(env);
configureEmbeddings(config, () => providerFromEnv(env, Boolean(process.env.EMBEDDING_DIMENSIONS)));
await ensureSearchIndexes(db, { dimensions: config.dimensions });
started = Date.now();
const embedder = await getEmbedder({ wait: true });
configureRerankerFromEnv({ ...env, dimensionsExplicit: false });
const reranker = await getReranker({ wait: true });
console.info(
  `Embeddings: ${embedder ? `${embedder.name} ${embedder.model} (${embedder.dimensions}d)` : "none"}, reranker: ${reranker?.model ?? "off"}, ready in ${Date.now() - started} ms`,
);
started = Date.now();
const queued = await reindexAll(db);
while ((await processSearchJobs(db, 16)) > 0);
// As the search worker does after bulk indexing.
await maintainSearchTables(db);
console.info(`Indexed ${queued} pages in ${Date.now() - started} ms`);

type Outcome = {
  case: EvalCase;
  split: "dev" | "test";
  /** 1-based rank of the first expected page, 0 when it is not in the top 10. */
  rank: number;
  /** The expected answer text was in a passage of the expected page (top 3 only); null when not checked. */
  passage: boolean | null;
  /** The result says the wiki does not answer this (no hits, or every hit marked weak). */
  saysNone: boolean;
  leaked: string[];
  top: string[];
  /** Evidence of the first hit, for calibrating the strength signal (`--evidence`). */
  evidence: SearchHit["evidence"];
  sims: number[];
  hits: Array<Pick<SearchHit, "strength" | "score" | "evidence"> & { title: string }>;
  ms: number;
};

const saysNone = (result: SearchResult) => result.hits.every((h) => h.strength === "weak");

const alternativeCount = args.get("alternatives") === "1" ? 1 : 2;

async function runCase(evalCase: EvalCase, withAlternatives: boolean): Promise<Outcome> {
  const principal = principals[evalCase.as ?? "mara"];
  const alternatives = withAlternatives
    ? ALTERNATIVES[evalCase.query]?.slice(0, alternativeCount)
    : undefined;
  const t = performance.now();
  const result = await searchWithMode(db, principal, {
    query: evalCase.query,
    ...(alternatives ? { alternatives } : {}),
    limit: args.has("dump") ? 20 : 10,
    explain: true,
    ...(evalCase.scope ? { scope: evalCase.scope } : {}),
  });
  const ms = performance.now() - t;
  const titles = result.hits.map((h) => h.page.title).slice(0, 10);
  const rank = titles.findIndex((title) => evalCase.expect.includes(title)) + 1;
  let passage: boolean | null = null;
  if (evalCase.answer) {
    const hit = rank >= 1 && rank <= 3 ? result.hits[rank - 1] : undefined;
    const wanted = evalCase.answer.toLowerCase();
    passage = Boolean(hit?.passages.some((p) => p.text.toLowerCase().includes(wanted)));
  }
  return {
    case: evalCase,
    split: splitOf(evalCase),
    rank,
    passage,
    saysNone: saysNone(result),
    leaked: (evalCase.as ?? "mara") === "mara" ? titles.filter((t) => FORBIDDEN_FOR_MARA.includes(t)) : [],
    top: titles.slice(0, 3),
    evidence: result.hits[0]?.evidence,
    sims: result.hits.map((h) => h.evidence?.similarity ?? 0),
    hits: result.hits.map((h) => ({
      title: h.page.title,
      strength: h.strength,
      score: h.score,
      evidence: h.evidence,
    })),
    ms,
  };
}

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "-");
const quantile = (values: number[], q: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
};

type Summary = {
  n: number;
  hit1: number;
  hit3: number;
  hit10: number;
  mrr: number;
  passage: [number, number];
  /** Answerable cases where the result claimed nothing was found. */
  falseNone: number;
  /** Unanswerable cases (and how many the result flagged as such). */
  none: [number, number];
};

function summarise(outcomes: Outcome[]): Summary {
  const answerable = outcomes.filter((o) => o.case.expect.length);
  const unanswerable = outcomes.filter((o) => !o.case.expect.length);
  const checked = answerable.filter((o) => o.passage !== null);
  return {
    n: answerable.length,
    hit1: answerable.filter((o) => o.rank === 1).length,
    hit3: answerable.filter((o) => o.rank >= 1 && o.rank <= 3).length,
    hit10: answerable.filter((o) => o.rank >= 1).length,
    mrr: answerable.reduce((s, o) => s + (o.rank ? 1 / o.rank : 0), 0) / (answerable.length || 1),
    passage: [checked.filter((o) => o.passage).length, checked.length],
    falseNone: answerable.filter((o) => o.saysNone).length,
    none: [unanswerable.filter((o) => o.saysNone).length, unanswerable.length],
  };
}

function row(label: string, s: Summary): string {
  const cells = s.n
    ? [
        `${pct(s.hit1, s.n)}`.padStart(5),
        `${pct(s.hit3, s.n)}`.padStart(5),
        `${pct(s.hit10, s.n)}`.padStart(5),
        s.mrr.toFixed(3).padStart(6),
        `${pct(...s.passage)} (${s.passage[1]})`.padStart(10),
        `${s.falseNone}`.padStart(6),
      ]
    : ["", "", "", "", "", ""].map((x, i) => x.padStart([5, 5, 5, 6, 10, 6][i] ?? 0));
  const none = s.none[1] ? `${pct(...s.none)} of ${s.none[1]}` : "";
  return `  ${label.padEnd(14)} ${String(s.n + s.none[1]).padStart(4)} ${cells.join(" ")}  ${none}`;
}

function report(label: string, outcomes: Outcome[]) {
  console.info(`\n${label}`);
  console.info(
    `  ${"".padEnd(14)} ${"n".padStart(4)} ${"hit@1".padStart(5)} ${"hit@3".padStart(5)} ${"@10".padStart(5)} ${"MRR".padStart(6)} ${"passage@3".padStart(10)} ${"falseØ".padStart(6)}  no-answer flagged`,
  );
  for (const split of ["dev", "test"] as const) {
    const part = outcomes.filter((o) => o.split === split);
    console.info(row(split === "dev" ? "DEV" : "HELD-OUT", summarise(part)));
    const groups = (key: (o: Outcome) => string) => [...new Set(part.map(key))].sort();
    for (const g of groups((o) => o.case.category))
      console.info(row(`  ${g}`, summarise(part.filter((o) => o.case.category === g))));
    for (const g of groups((o) => o.case.lang))
      console.info(row(`  ${g}`, summarise(part.filter((o) => o.case.lang === g && o.case.expect.length))));
    const crossLanguage = part.filter((o) => o.case.expect.length && o.case.lang[0] !== o.case.lang[3]);
    console.info(row("  cross-lang", summarise(crossLanguage)));
  }
  const ms = outcomes.map((o) => o.ms);
  console.info(`  latency p50 ${quantile(ms, 0.5).toFixed(1)} ms, p95 ${quantile(ms, 0.95).toFixed(1)} ms`);
  const leaks = outcomes.filter((o) => o.leaked.length);
  console.info(
    leaks.length
      ? `  LEAK: ${leaks.map((o) => `${o.case.query} -> ${o.leaked.join(", ")}`).join("; ")}`
      : "  No private page of another person was returned.",
  );
  if (args.has("evidence")) {
    console.info("  kind  sim    cov   id  title rerank  query");
    for (const o of outcomes.filter((o) => o.split === "dev")) {
      const e = o.evidence;
      const kind = !o.case.expect.length ? "NONE" : o.rank === 1 ? "ok" : "miss";
      console.info(
        `  ${kind.padEnd(5)} ${(e?.similarity ?? 0).toFixed(3)} ${(e?.coverage ?? 0).toFixed(2)} ${e?.identifier ? "id" : "  "}  ${(e?.title ?? 0).toFixed(2)}  ${e?.rerank?.toFixed(2) ?? "  -  "} m=${((o.sims[0] ?? 0) - (o.sims[4] ?? 0)).toFixed(3)} ${o.case.query}`,
      );
    }
  }
  if (args.has("show")) {
    for (const o of outcomes.filter((o) => o.split === "dev")) {
      const missed = o.case.expect.length ? o.rank !== 1 || o.passage === false : !o.saysNone;
      if (!missed) continue;
      const mark = o.case.expect.length ? (o.rank ? `#${o.rank}` : "--") : "Ø?";
      console.info(
        `  ${mark.padEnd(3)} ${o.case.category.padEnd(10)} ${o.case.query}  ->  ${o.top.join(" | ") || "(nothing)"}` +
          (o.passage === false ? "  [passage missing answer]" : "") +
          (o.case.expect.length && o.saysNone ? "  [flagged none]" : ""),
      );
    }
  }
}

const results: Record<string, Outcome[]> = {};
async function run(label: string, withAlternatives = false) {
  const outcomes: Outcome[] = [];
  for (const evalCase of CASES) await runCase(evalCase, withAlternatives); // warm-up: caches and query plans
  for (const evalCase of CASES) outcomes.push(await runCase(evalCase, withAlternatives));
  results[label] = outcomes;
  report(label, outcomes);
}

async function runBoth(label: string) {
  await run(label);
  if (!args.has("alternatives")) return;
  const covered = CASES.filter((c) => ALTERNATIVES[c.query]).length;
  await run(`${label} + ${alternativeCount} alternative(s) for ${covered} cases`, true);
}

const only = args.get("only");
if (embedder && only !== "keyword") await runBoth(reranker ? "Hybrid + rerank" : "Hybrid");
if (only !== "hybrid") {
  configureEmbeddings({ name: "none", model: null, dimensions: null }, () => null);
  configureReranker(null, () => null);
  await runBoth("Keyword only (embeddings unavailable)");
}
const jsonPath = args.get("json");
if (jsonPath) {
  const out = Object.fromEntries(
    Object.entries(results).map(([label, outcomes]) => [
      label,
      {
        dev: summarise(outcomes.filter((o) => o.split === "dev")),
        test: summarise(outcomes.filter((o) => o.split === "test")),
        cases: outcomes.map((o) => ({
          query: o.case.query,
          split: o.split,
          rank: o.rank,
          passage: o.passage,
        })),
      },
    ]),
  );
  writeFileSync(jsonPath, JSON.stringify(out, null, 2));
}
const dumpPath = args.get("dump");
if (dumpPath) {
  // With alternatives, the run that used them.
  const outcomes = Object.values(results)[args.has("alternatives") ? 1 : 0] ?? [];
  writeFileSync(dumpPath, JSON.stringify(outcomes.map((o) => ({ ...o.case, split: o.split, hits: o.hits }))));
}
await handle.close();
