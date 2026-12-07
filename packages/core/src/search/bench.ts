/**
 * Search at scale: a synthetic workspace with thousands of pages, many spaces with mixed permissions and
 * private notes for many people, indexed with the configured embedding model.
 *
 *   node packages/core/src/search/bench.ts [--pages=4000] [--users=300] [--queries=N] [--rebuild] [--reindex] [--reembed]
 *     [--explain] [--slow] [--alternatives=2] [--db=pglite://./.data/search/bench] [--json=out.json]
 *
 * The database is kept between runs (building it embeds every chunk once); `--rebuild` starts over. Reports
 * search latency (p50/p95) for several callers and scopes, `--explain` prints the query plans of the three
 * lanes with their permission filter, `--reindex` times a full re-index of unchanged content and `--reembed`
 * one after a model change (every chunk embedded again), both while searches keep running. `--alternatives=N`
 * sends N other phrasings with every query (as an AI caller does) and also times first searches, whose
 * phrasings all have to be embedded.
 */
import { readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createDatabase, runMigrations } from "@octavo/db";
import {
  member,
  organization,
  page,
  pageChunk,
  space,
  spaceGrant,
  user,
  workspaceSettings,
} from "@octavo/db/schema";
import { env } from "@octavo/env";
import { resolveFromRoot } from "@octavo/env/paths";
import { createId } from "@paralleldrive/cuid2";
import { and, count, eq, isNotNull, ne, sql } from "drizzle-orm";
import { excerptOf, markdownToTiptap } from "../markdown.ts";
import { type Principal, principalFromSession } from "../principal.ts";
import { MORE_PAGES } from "../seed/more-pages.ts";
import { PAGES } from "../seed/pages.ts";
import { configureEmbeddings, getEmbedder } from "./embeddings.ts";
import { ALTERNATIVES } from "./eval-alternatives.ts";
import { CASES } from "./eval-cases.ts";
import { searchWithMode, suggestPages } from "./index.ts";
import { maintainSearchTables, processSearchJobs, reindexAll, sweepSearchIndex } from "./indexer.ts";
import { embeddingConfigFromEnv, providerFromEnv } from "./providers.ts";
import { ensureSearchIndexes } from "./setup.ts";
import type { SearchArea } from "./scope.ts";

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [key = "", value = "true"] = a.replace(/^--/, "").split("=");
    return [key, value] as const;
  }),
);
const PAGE_COUNT = Number(args.get("pages") ?? 4000);
const USER_COUNT = Number(args.get("users") ?? 300);
const DB_URL = args.get("db") ?? "pglite://./.data/search/bench";
const ORG_SLUG = "bench";

// Deterministic data: the same arguments build the same workspace.
let seed = 42;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;

const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
};
const ms = (n: number) => `${n.toFixed(1)} ms`;
const stats = (values: number[]) =>
  `p50 ${ms(percentile(values, 50))}, p95 ${ms(percentile(values, 95))}, max ${ms(Math.max(...values))}`;
const report: Record<string, unknown> = {};

if (args.has("rebuild") && DB_URL.startsWith("pglite://")) {
  const dir = resolveFromRoot(DB_URL.slice("pglite://".length));
  // Only ever removes a benchmark database of its own.
  if (!dir.replaceAll("\\", "/").includes("/.data/search/")) throw new Error(`Refusing to delete ${dir}`);
  rmSync(dir, { recursive: true, force: true });
}

const handle = createDatabase(DB_URL);
await runMigrations(handle);
const { db } = handle;
const config = embeddingConfigFromEnv(env);
configureEmbeddings(config, () => providerFromEnv(env, Boolean(process.env.EMBEDDING_DIMENSIONS)));
await ensureSearchIndexes(db, { dimensions: config.dimensions });
const embedder = await getEmbedder({ wait: true });
console.info(
  `Embeddings: ${embedder ? `${embedder.model} (${embedder.dimensions}d)` : "none"}; database ${DB_URL}`,
);

// --- Synthetic workspace -------------------------------------------------------------------------------

const SECTIONS = [...PAGES, ...MORE_PAGES].flatMap((p) =>
  p.body
    .replace(/\]\(page:[a-z0-9-]+\)/g, "]()")
    .split(/^(?=## )/m)
    .map((s) => s.trim())
    .filter((s) => s.length > 80)
    .map((text) => ({ source: p.title, text })),
);
const SITES = ["Westland", "Utrecht", "Almería", "Valencia", "Venlo", "Murcia", "Bleiswijk", "Pijnacker"];
const TEAMS = ["Platform", "Fleet", "Vision", "Support", "Sales", "People", "Finance", "Field service"];
const NAMES = ["Mara", "Jonas", "Ines", "Theo", "Sanne", "Pieter", "Lucía", "Jan", "Femke", "Daan", "Lena"];
const WORDS = SECTIONS.flatMap((s) => s.text.match(/\p{L}{5,}/gu) ?? []);

/** A section with its numbers, names and some words changed, so near-duplicates differ like real pages do. */
function vary(text: string): string {
  const out = text
    .replace(/\d/g, () => String(Math.floor(random() * 10)))
    .replace(/\b(Mara|Jonas|Ines|Theo)\b/g, () => pick(NAMES));
  const extra = Array.from({ length: 6 + Math.floor(random() * 10) }, () => pick(WORDS)).join(" ");
  const code =
    random() < 0.3 ? ` Ref ${pick(["FX", "RMA", "OPS", "HR"])}-${Math.floor(random() * 9000) + 1000}.` : "";
  return `${out}\n\n${pick(SITES)}, ${pick(TEAMS)}: ${extra}.${code}`;
}

function syntheticPage(i: number) {
  const main = pick(SECTIONS);
  const sections = [main, ...Array.from({ length: 3 + Math.floor(random() * 5) }, () => pick(SECTIONS))];
  return {
    title: `${main.source}: ${pick(SITES)} ${pick(TEAMS)} ${2020 + (i % 7)}`,
    markdown: sections.map((s) => vary(s.text)).join("\n\n"),
  };
}

async function buildWorkspace(): Promise<string> {
  const started = Date.now();
  const orgId = createId();
  const now = Date.now();
  await db
    .insert(organization)
    .values({ id: orgId, name: "Bench Corp", slug: ORG_SLUG, createdAt: new Date() });
  await db.insert(workspaceSettings).values({ organizationId: orgId });
  const users = Array.from({ length: USER_COUNT }, (_, i) => ({
    id: createId(),
    name: `User ${i}`,
    email: `user${i}@bench.example`,
    role: i === 0 ? "owner" : i < 6 ? "admin" : i % 2 ? "editor" : "viewer",
  }));
  for (let i = 0; i < users.length; i += 200) {
    const batch = users.slice(i, i + 200);
    await db.insert(user).values(batch.map(({ id, name, email }) => ({ id, name, email })));
    await db.insert(member).values(
      batch.map((u) => ({
        id: createId(),
        organizationId: orgId,
        userId: u.id,
        role: u.role,
        createdAt: new Date(),
      })),
    );
  }
  // 60 shared spaces, a third restricted to their members; one personal space per person.
  const shared = Array.from({ length: 60 }, (_, i) => ({
    id: createId(),
    organizationId: orgId,
    name: `${pick(TEAMS)} ${pick(SITES)} ${i}`,
    slug: `space-${i}`,
    defaultAccess: (i % 3 === 0 ? "none" : "edit") as "none" | "edit",
  }));
  await db.insert(space).values(shared);
  const memberships = shared
    .filter((s) => s.defaultAccess === "none")
    .flatMap((s) =>
      [...new Set(Array.from({ length: 5 + Math.floor(random() * 25) }, () => pick(users).id))].map(
        (userId) => ({
          spaceId: s.id,
          subjectType: "user" as const,
          subjectId: userId,
          level: "edit" as const,
        }),
      ),
    );
  await db.insert(spaceGrant).values(memberships);
  const personal = users.map((u, i) => ({
    id: createId(),
    organizationId: orgId,
    name: "My notes",
    slug: `notes-${i}`,
    kind: "personal" as const,
    defaultAccess: "none" as const,
    ownerId: u.id,
  }));
  for (let i = 0; i < personal.length; i += 200) await db.insert(space).values(personal.slice(i, i + 200));

  type Row = typeof page.$inferInsert;
  const rows: Row[] = [];
  const row = (spaceId: string, author: string, i: number, extra: Partial<Row> = {}): Row => {
    const { title, markdown } = syntheticPage(i);
    const content = markdownToTiptap(markdown);
    const updatedAt = new Date(now - Math.floor(random() * 700) * 86_400_000);
    return {
      id: createId(),
      organizationId: orgId,
      spaceId,
      title,
      slug: `page-${i}`,
      content,
      contentMarkdown: markdown,
      excerpt: excerptOf(content),
      position: `a${i.toString(36).padStart(6, "0")}`,
      status: random() < 0.08 ? "draft" : "published",
      createdBy: author,
      updatedBy: author,
      createdAt: updatedAt,
      updatedAt,
      ...extra,
    };
  };
  for (let i = 0; i < PAGE_COUNT; i++) rows.push(row(pick(shared).id, pick(users).id, i));
  // Private notes for two thirds of the people, a third of them memory entries.
  personal.forEach((s, u) => {
    if (u % 3 === 2) return;
    for (let n = 0; n < 6; n++)
      rows.push(row(s.id, s.ownerId, PAGE_COUNT + u * 6 + n, { status: "published", isMemory: n < 2 }));
  });
  for (let i = 0; i < rows.length; i += 250) await db.insert(page).values(rows.slice(i, i + 250));
  console.info(
    `Created ${rows.length} pages (${PAGE_COUNT} shared, ${rows.length - PAGE_COUNT} private) in ${shared.length + personal.length} spaces for ${users.length} people in ${Date.now() - started} ms`,
  );
  return orgId;
}

/**
 * Runs the indexing queue to the end like the search worker does: batches of 8 pages, yielding to other
 * work (requests, searches) between batches.
 */
async function drainQueue(label: string): Promise<{ seconds: number; pages: number }> {
  const started = Date.now();
  let pages = 0;
  let lastLog = started;
  for (let n = await processSearchJobs(db, 8); n > 0; n = await processSearchJobs(db, 8)) {
    pages += n;
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (Date.now() - lastLog > 15_000) {
      lastLog = Date.now();
      console.info(`  ${label}: ${pages} pages, ${((Date.now() - started) / 1000).toFixed(0)} s`);
    }
  }
  return { seconds: (Date.now() - started) / 1000, pages };
}

const [existing] = await db
  .select({ id: organization.id })
  .from(organization)
  .where(eq(organization.slug, ORG_SLUG));
const orgId = existing?.id ?? (await buildWorkspace());
const pending = await reindexAllIfUnindexed(orgId);
async function reindexAllIfUnindexed(id: string): Promise<boolean> {
  const [row] = await db.select({ chunks: count() }).from(pageChunk).where(eq(pageChunk.organizationId, id));
  if ((row?.chunks ?? 0) > 0) return false;
  await reindexAll(db, id);
  return true;
}
if (pending) {
  const { seconds, pages } = await drainQueue("initial index");
  report.initialIndex = { seconds, pages };
  console.info(`Initial index (every chunk embedded): ${pages} pages in ${seconds.toFixed(0)} s`);
}
// Jobs left over from an interrupted run.
await drainQueue("leftover jobs");
// What the search worker does after bulk indexing (PGlite has no autovacuum).
{
  const started = Date.now();
  await maintainSearchTables(db);
  const took = Date.now() - started;
  report.maintenanceMs = took;
  console.info(`Vacuum and planner statistics in ${took} ms`);
}

const [sizes] = await db
  .select({
    pages: sql<number>`count(distinct ${pageChunk.pageId})`.mapWith(Number),
    chunks: count(),
    embedded: sql<number>`count(${pageChunk.embedding})`.mapWith(Number),
  })
  .from(pageChunk)
  .where(eq(pageChunk.organizationId, orgId));
const dirSize = (dir: string): number =>
  readdirSync(dir, { withFileTypes: true }).reduce(
    (sum, e) => sum + (e.isDirectory() ? dirSize(join(dir, e.name)) : statSync(join(dir, e.name)).size),
    0,
  );
const onDisk = DB_URL.startsWith("pglite://")
  ? dirSize(resolveFromRoot(DB_URL.slice("pglite://".length)))
  : null;
report.size = { ...sizes, bytesOnDisk: onDisk };
console.info(
  `Index: ${sizes?.pages} pages, ${sizes?.chunks} chunks (${sizes?.embedded} with vectors)${onDisk ? `, ${(onDisk / 1e6).toFixed(0)} MB on disk` : ""}`,
);

// --- Callers -------------------------------------------------------------------------------------------

async function principal(role: string, privateSpaces: "most" | "few" | "none"): Promise<Principal> {
  const rows = await db
    .select({ id: member.userId, spaces: sql<number>`count(${spaceGrant.spaceId})`.mapWith(Number) })
    .from(member)
    .leftJoin(spaceGrant, and(eq(spaceGrant.subjectType, "user"), eq(spaceGrant.subjectId, member.userId)))
    .innerJoin(
      space,
      and(eq(space.organizationId, orgId), eq(space.kind, "personal"), eq(space.ownerId, member.userId)),
    )
    .innerJoin(page, and(eq(page.spaceId, space.id), eq(page.isMemory, true)))
    .where(and(eq(member.organizationId, orgId), eq(member.role, role)))
    .groupBy(member.userId);
  rows.sort((a, b) => b.spaces - a.spaces);
  const chosen =
    privateSpaces === "most"
      ? rows[0]
      : privateSpaces === "few"
        ? rows[Math.floor(rows.length / 2)]
        : rows.at(-1);
  if (!chosen) throw new Error(`No ${role} with private notes`);
  return principalFromSession(db, { userId: chosen.id, activeOrganizationId: orgId });
}
const callers = {
  owner: await principal("owner", "most"),
  editor: await principal("editor", "few"),
  viewer: await principal("viewer", "none"),
};
const [bigSpace] = await db
  .select({ id: page.spaceId, pages: count() })
  .from(page)
  .innerJoin(space, eq(space.id, page.spaceId))
  .where(and(eq(page.organizationId, orgId), ne(space.defaultAccess, "none"), eq(space.kind, "standard")))
  .groupBy(page.spaceId)
  .orderBy(sql`count(*) desc`)
  .limit(1);

// Every fourth evaluation question: short keywords, long questions, codes, typos, both languages.
const QUERIES = CASES.filter((_, i) => i % 4 === 0)
  .map((c) => c.query)
  .slice(0, Number(args.get("queries") ?? 100));

const ALTERNATIVE_COUNT = Number(args.get("alternatives") ?? 0);
/** The eval's alternatives where there are some, then keyword forms of the question. */
function alternativesOf(query: string): string[] | undefined {
  if (!ALTERNATIVE_COUNT) return undefined;
  const words = query.replace(/[?!.,]/g, "").split(/\s+/);
  const keywords = words.filter((w) => w.length > 3).join(" ");
  const candidates = [
    ...(ALTERNATIVES[query] ?? []),
    keywords,
    `${keywords} overview`,
    words.reverse().join(" "),
  ];
  return [...new Set(candidates.filter((c) => c && c !== query))].slice(0, ALTERNATIVE_COUNT);
}

type Scenario = { name: string; who: Principal; scope: SearchArea; spaceId?: string };
const SCENARIOS: Scenario[] = [
  { name: "owner, everything", who: callers.owner, scope: "all" },
  { name: "editor, everything", who: callers.editor, scope: "all" },
  { name: "viewer, everything", who: callers.viewer, scope: "all" },
  { name: "viewer, shared wiki only", who: callers.viewer, scope: "wiki" },
  {
    name: "editor, one space",
    who: callers.editor,
    scope: "all",
    ...(bigSpace ? { spaceId: bigSpace.id } : {}),
  },
  { name: "viewer, private notes (recall)", who: callers.viewer, scope: "private" },
];

/** `suffix` makes the question and its alternatives new, so nothing is cached. */
async function timeSearch(
  s: Scenario,
  query: string,
  suffix = "",
): Promise<{ ms: number; hits: number; mode: string }> {
  const alternatives = alternativesOf(query)?.map((a) => a + suffix);
  const started = performance.now();
  const result = await searchWithMode(db, s.who, {
    query: query + suffix,
    ...(alternatives ? { alternatives } : {}),
    scope: s.scope,
    limit: 8,
    ...(s.spaceId ? { spaceId: s.spaceId } : {}),
  });
  return { ms: performance.now() - started, hits: result.hits.length, mode: result.mode };
}

async function runScenarios(label: string) {
  const out: Record<string, { p50: number; p95: number; max: number; empty: number }> = {};
  console.info(`\n${label} (${QUERIES.length} queries each, query vectors cached)`);
  for (const s of SCENARIOS) {
    const times: number[] = [];
    let empty = 0;
    for (const q of QUERIES) await timeSearch(s, q); // warm-up: caches, query vectors
    for (const q of QUERIES) {
      const r = await timeSearch(s, q);
      times.push(r.ms);
      if (!r.hits) empty++;
    }
    out[s.name] = { p50: percentile(times, 50), p95: percentile(times, 95), max: Math.max(...times), empty };
    if (args.has("slow")) {
      const slowest = QUERIES.map((q, i) => [times[i] ?? 0, q] as const).sort((a, b) => b[0] - a[0]);
      for (const [t, q] of slowest.slice(0, 3)) console.info(`      ${ms(t)}  ${q}`);
    }
    console.info(`  ${s.name.padEnd(34)} ${stats(times)}${empty ? ` (${empty} without results)` : ""}`);
  }
  return out;
}

if (args.has("explain")) await explain();

if (embedder) {
  const times: number[] = [];
  for (const q of QUERIES) {
    const started = performance.now();
    await embedder.embed([q], "query");
    times.push(performance.now() - started);
  }
  report.queryEmbedding = { p50: percentile(times, 50), p95: percentile(times, 95) };
  console.info(`\nQuery embedding (once per new query, added to the first search): ${stats(times)}`);
}
report.hybrid = await runScenarios(
  ALTERNATIVE_COUNT ? `Hybrid search, ${ALTERNATIVE_COUNT} alternatives per query` : "Hybrid search",
);
if (embedder) {
  // New questions: nothing cached, so every phrasing is embedded first (a numbered suffix makes each one new).
  const times: number[] = [];
  const scenario = SCENARIOS[1] as Scenario;
  for (const [i, q] of QUERIES.entries()) times.push((await timeSearch(scenario, q, ` (${i})`)).ms);
  report.firstSearch = { p50: percentile(times, 50), p95: percentile(times, 95) };
  console.info(`  ${"editor, everything, new question".padEnd(34)} ${stats(times)}`);
}

{
  const times: number[] = [];
  for (const q of QUERIES) {
    const prefix = q.split(/\s+/)[0]?.slice(0, 5) ?? q;
    const started = performance.now();
    await suggestPages(db, callers.editor, { query: prefix, limit: 8 });
    times.push(performance.now() - started);
  }
  report.suggest = { p50: percentile(times, 50), p95: percentile(times, 95) };
  console.info(`  ${"title suggestions (palette)".padEnd(34)} ${stats(times)}`);
}

// --- Query plans ---------------------------------------------------------------------------------------

type Captured = { text: string; params: unknown[] };
type QueryFn = (text: string, params?: unknown[], options?: unknown) => Promise<unknown>;
type PgliteLike = {
  query: QueryFn;
  transaction: (fn: (tx: { query: QueryFn }) => Promise<unknown>) => Promise<unknown>;
};

/** The SQL the lanes send for one search, captured at the PGlite client. */
async function captureLaneSql(query: string, who: Principal): Promise<Captured[]> {
  const client = (db as unknown as { $client: PgliteLike }).$client;
  const captured: Captured[] = [];
  const wrap =
    (fn: QueryFn): QueryFn =>
    (text, params, options) => {
      captured.push({ text, params: params ?? [] });
      return fn(text, params, options);
    };
  const { query: originalQuery, transaction: originalTransaction } = client;
  client.query = wrap(originalQuery.bind(client));
  client.transaction = (fn) =>
    originalTransaction.call(client, (tx) => {
      tx.query = wrap(tx.query.bind(tx));
      return fn(tx);
    });
  try {
    await searchWithMode(db, who, { query, scope: "all", limit: 8 });
  } finally {
    client.query = originalQuery;
    client.transaction = originalTransaction;
  }
  return captured;
}

async function explain() {
  if (!DB_URL.startsWith("pglite://")) {
    console.info("\nQuery plans: only captured on PGlite (run with a pglite:// database).");
    return;
  }
  const client = (db as unknown as { $client: PgliteLike }).$client;
  const lanes = [
    { name: "vector lane", match: (t: string) => t.includes("<=>") },
    { name: "keyword lane", match: (t: string) => t.includes("ts_rank_cd") },
    { name: "title lane", match: (t: string) => t.startsWith("select") && t.includes("<%") },
  ];
  const plans: Record<string, string> = {};
  // --explain='["a query", …]' explains these instead of the two defaults.
  const custom = args.get("explain") === "true" ? [] : (JSON.parse(args.get("explain") ?? "[]") as string[]);
  const queries: Array<readonly [string, string, Principal]> = custom.length
    ? custom.map((q) => ["custom, editor", q, callers.editor] as const)
    : [
        ["question, editor", "How do I request a new laptop?", callers.editor],
        ["code, viewer", "E122", callers.viewer],
      ];
  for (const [label, q, who] of queries) {
    const captured = await captureLaneSql(q, who);
    for (const lane of lanes) {
      const statement = captured.find((c) => lane.match(c.text));
      if (!statement) continue;
      const plan = (await client.transaction(async (tx) => {
        await tx.query("set local hnsw.iterative_scan = relaxed_order");
        await tx.query("set local hnsw.ef_search = 100");
        await tx.query("set local pg_trgm.word_similarity_threshold = 0.5");
        // The title lane runs with these off (see titleLane).
        if (lane.name === "title lane") await tx.query("set local enable_seqscan = off");
        return tx.query(`explain (analyze, buffers off, costs off) ${statement.text}`, statement.params);
      })) as { rows: Array<Record<string, string>> };
      // Query vectors and space id lists make plans unreadable; shorten them.
      const text = plan.rows
        .map((r) => String(Object.values(r)[0]))
        .join("\n")
        .replace(/'\[[-\d.,e]+\]'/g, "'[vector]'")
        .replace(/'\{([a-z0-9,]+)\}'/g, (_, ids: string) => `'{${ids.split(",").length} ids}'`);
      plans[`${lane.name}: ${label}`] = text;
      console.info(`\n--- ${lane.name} (${label}: "${q}")\n${text}`);
    }
  }
  report.plans = plans;
}

// --- Re-indexing while searching -----------------------------------------------------------------------

/** Searches in a loop while `work` runs; returns the search latencies seen meanwhile. */
async function searchWhile(work: Promise<unknown>): Promise<number[]> {
  let done = false;
  void work.finally(() => {
    done = true;
  });
  const times: number[] = [];
  const scenario = SCENARIOS[1] as Scenario;
  for (let i = 0; !done; i++) {
    times.push((await timeSearch(scenario, QUERIES[i % QUERIES.length] as string)).ms);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  await work;
  return times;
}

if (args.has("reindex")) {
  const queued = await reindexAll(db, orgId);
  const work = drainQueue("re-index");
  const times = await searchWhile(work);
  const { seconds } = await work;
  await maintainSearchTables(db); // as the worker does once the queue is empty
  report.reindexUnchanged = {
    pages: queued,
    seconds,
    searches: times.length,
    p50: percentile(times, 50),
    p95: percentile(times, 95),
  };
  console.info(
    `\nFull re-index, content unchanged (vectors reused): ${queued} pages in ${seconds.toFixed(1)} s; ${times.length} searches meanwhile: ${stats(times)}`,
  );
}

if (args.has("reembed") && embedder) {
  // A model change: every vector is stale, the sweep queues every page and the worker embeds them again.
  await db
    .update(pageChunk)
    .set({ embeddingModel: "previous-model" })
    .where(and(eq(pageChunk.organizationId, orgId), isNotNull(pageChunk.embedding)));
  const queued = await sweepSearchIndex(db, embedder);
  const work = drainQueue("re-embed");
  const times = await searchWhile(work);
  const { seconds } = await work;
  await maintainSearchTables(db); // as the worker does once the queue is empty
  report.reembed = {
    pages: queued,
    seconds,
    searches: times.length,
    p50: percentile(times, 50),
    p95: percentile(times, 95),
  };
  console.info(
    `\nRe-index after a model change (every chunk embedded again): ${queued} pages in ${seconds.toFixed(0)} s; ${times.length} searches meanwhile: ${stats(times)}`,
  );
}

if (args.has("json")) writeFileSync(args.get("json") as string, JSON.stringify(report, null, 2));
await handle.close();
