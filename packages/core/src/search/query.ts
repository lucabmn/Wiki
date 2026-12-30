import type { Database } from "@octavo/db";
import { page, pageChunk, pageReview, space } from "@octavo/db/schema";
import { reviewStateSql } from "../review-state.ts";
import { anyViewRestrictedSql } from "../access.ts";
import { env } from "@octavo/env";
import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, isNull, ne, or, type SQL, sql } from "drizzle-orm";
import { outlineOf } from "../markdown.ts";
import { hasScope, type Principal } from "../principal.ts";
import { HEADING_SEPARATOR, TITLE_ORDINAL } from "./chunker.ts";
import { type EmbeddingProvider, getEmbedder, reportEmbedderFailure } from "./embeddings.ts";
import { competitionRanks, RRF_K, reciprocalRankFusion } from "./fusion.ts";
import { indexPendingWrites } from "./indexer.ts";
import { detectLanguage, type Language } from "./language.ts";
import { getReranker, type Reranker, reportRerankerFailure } from "./rerank.ts";
import { type SearchArea, type SearchScope, searchScope } from "./scope.ts";
import { searchCapabilities } from "./setup.ts";
import {
  atLeastTsQuery,
  fold,
  highlightRanges,
  identifierTokens,
  prefixTsQuery,
  queryTerms,
} from "./terms.ts";
import type {
  HitEvidence,
  HitStrength,
  MatchKind,
  SearchHit,
  SearchInput,
  SearchPageRef,
  SearchPassage,
  SearchResult,
} from "./types.ts";

/** Ranking knobs, tuned with `eval.ts` on the demo workspace (dev split). */
export const RANKING = {
  /** Vector candidates per language group (same language as the query, other languages). */
  vectorCandidates: 40,
  keywordCandidates: 40,
  titleCandidates: 20,
  /** Vector hits below this cosine similarity are noise for e5-style models. */
  minSimilarity: 0.8,
  /** ...and so are hits far below the best one for this query. */
  similarityWindow: 0.04,
  /**
   * e5 models score text in the query's own language about this much higher than the same content in another
   * language; it is added to chunks in another language than the query. Measured on the demo workspace.
   */
  crossLingualBoost: 0.03,
  vectorWeight: 1,
  keywordWeight: 1,
  /** Chunks containing an identifier from the query ("E122", "wg-quick") get a vote of their own. */
  identifierWeight: 1,
  /** Share of the query terms a chunk must contain (queries with 3+ terms). */
  keywordMinCoverage: 0.5,
  titleWeight: 1.2,
  /** Extra passages of a page add a little to its score. */
  supportWeight: 0.25,
  maxPassages: 3,
  /** Passages scoring below this share of the page's best passage are dropped. */
  passageCutoff: 0.6,
  /** Chunks the cross-encoder re-scores (at most two per page). */
  rerankDepth: 16,
  /** Final order = RRF of the hybrid order and the cross-encoder order; this weighs the cross-encoder. */
  rerankWeight: 1,
  rerankK: 10,
  /** Clear matches before partial ones before loose ones; within a tier the fused order stands. */
  strengthOrder: true,
  /** Pages ordered by strength before the result is cut to the limit, so the limit does not change the order. */
  strengthPool: 20,
  /** Nearest page titles (the title rows) and their vote, which counts per page. */
  titleVectorCandidates: 20,
  titleVectorWeight: 1,
  /** Title vectors below the best title by more than this are left out. */
  titleSimilarityWindow: 0.04,
  /** Share of the title's similarity added to each chunk's similarity in the vector lane (see `semanticCandidates`). */
  titleBlend: 0.5,
  /**
   * A keyword match votes in proportion to the share of the query it covers, weighted by how rare each word is
   * among the pages the caller can read (1 = every match votes fully, as plain RRF).
   */
  keywordCoverageVote: true,
  /** Words in at least this share of the readable chunks are too common to make a chunk a keyword match. */
  commonTermShare: 0.2,
  /** RRF constant when merging the lists of several phrasings (`mergeVariants`). */
  variantK: 60,
};

/** Limits of the "how well does this hit answer the query" signal; see `strengthOf`. */
export const STRENGTH = {
  /**
   * Cosine similarity (after the language correction) of a clearly relevant chunk, and the level below which
   * a vector match alone does not make a hit relevant. Calibrated for the e5 family; other embedding models
   * are not used for the signal.
   */
  strongSimilarity: 0.86,
  weakSimilarity: 0.835,
  /** Share of the query found in one passage together with the page title, terms weighted by rarity. */
  strongCoverage: 0.75,
  partialCoverage: 0.5,
  /**
   * ...and only when that many readable passages or fewer would contain those words by chance: "robot" and
   * "stop" together on a support page are no evidence in a robotics company, "vpn" and "macos" are.
   */
  strongChance: 1,
  /** Cross-encoder logits (mMARCO MiniLM) that confirm or rule out a hit on their own. */
  strongRerank: 2,
  weakRerank: -6,
};

const TIER: Record<HitStrength, number> = { strong: 2, partial: 1, weak: 0 };

const MIN_QUERY_LENGTH = 2;
/** Other phrasings of the same question a caller (an AI) may add; each is searched like the query. */
export const MAX_ALTERNATIVES = 3;
/** Queries up to this many words are also compared with titles as a whole (typo-tolerant). */
const MAX_TITLE_QUERY_WORDS = 6;
const MAX_QUERY_LENGTH = 500;

const clampLimit = (limit: number | undefined, fallback: number, max: number) =>
  Math.min(Math.max(Math.trunc(limit ?? fallback), 1), max);

/**
 * Pages the scope allows: this workspace, readable spaces, not trashed, drafts only where the caller edits,
 * memory entries only for a memory search. Every lane applies it inside its SQL.
 */
function visiblePages(principal: Principal, scope: SearchScope): SQL {
  return and(
    eq(page.organizationId, principal.organizationId),
    inArray(page.spaceId, scope.readable),
    isNull(page.deletedAt),
    scope.drafts.length
      ? or(eq(page.status, "published"), inArray(page.spaceId, scope.drafts))
      : eq(page.status, "published"),
    scope.memoryOnly ? eq(page.isMemory, true) : undefined,
    // View restrictions: a hidden page never shapes a lane, a count, a snippet or the ranking.
    scope.pages,
  ) as SQL;
}

async function scopeFor(
  db: Database,
  principal: Principal,
  spaceId?: string,
  area: SearchArea = "all",
): Promise<SearchScope | null> {
  const scope = await searchScope(db, principal, area);
  if (spaceId) {
    if (!scope.readable.includes(spaceId)) return null;
    return { ...scope, readable: [spaceId], drafts: scope.drafts.filter((id) => id === spaceId) };
  }
  return scope.readable.length ? scope : null;
}

/** How much each query term says, from how many chunks of the workspace's shared wiki contain it. */
export type TermWeights = {
  /** Inverse document frequency, ln(1 + chunks / chunks with the term); a term found nowhere counts as found once. */
  weights: number[];
  /** ln(chunks / chunks with the term): what finding the term in a passage says against chance. */
  specificity: number[];
  /** Readable chunks. */
  total: number;
  /** Terms in at least `commonTermShare` of the chunks ("robot" in a robotics company); never all of them. */
  common: boolean[];
};

const COUNTS_TTL_MS = 10 * 60 * 1000;
const COUNTS_MAX = 2_000;
// Per corpus and term, a few minutes: they change slowly, and counting costs up to ~30 ms per term at 30k chunks.
const chunkCounts = new Map<string, { count: number; at: number }>();

function rememberCount(key: string, count: number) {
  if (chunkCounts.size >= COUNTS_MAX) chunkCounts.delete(chunkCounts.keys().next().value as string);
  chunkCounts.set(key, { count, at: Date.now() });
}

function recalled(key: string): number | undefined {
  const hit = chunkCounts.get(key);
  if (hit && Date.now() - hit.at < COUNTS_TTL_MS) return hit.count;
  chunkCounts.delete(key);
  return undefined;
}

/**
 * Published pages every member can read and AI clients may see: active spaces with default access and AI
 * access, pages without view restrictions (on themselves or above).
 */
function sharedWikiPages(db: Database, organizationId: string): SQL {
  return and(
    eq(page.organizationId, organizationId),
    isNull(page.deletedAt),
    eq(page.status, "published"),
    inArray(
      page.spaceId,
      db
        .select({ id: space.id })
        .from(space)
        .where(
          and(
            eq(space.organizationId, organizationId),
            eq(space.kind, "standard"),
            ne(space.defaultAccess, "none"),
            ne(space.aiAccess, "off"),
            isNull(space.archivedAt),
          ),
        ),
    ),
    sql`${page.id} not in ${anyViewRestrictedSql(organizationId)}`,
  ) as SQL;
}

const wikiLanguageCache = new Map<string, { languages: Language[]; at: number }>();

/**
 * Languages the shared wiki is written in, most used first (each with at least a tenth of the passages whose
 * language is known). Tells an AI caller which language to add when the person asks in another one.
 */
export async function wikiLanguages(db: Database, organizationId: string): Promise<Language[]> {
  const cached = wikiLanguageCache.get(organizationId);
  if (cached && Date.now() - cached.at < COUNTS_TTL_MS) return cached.languages;
  const rows = await db
    .select({ language: pageChunk.language, n: sql<number>`count(*)::int` })
    .from(pageChunk)
    .innerJoin(page, eq(page.id, pageChunk.pageId))
    .where(
      and(
        sharedWikiPages(db, organizationId),
        gte(pageChunk.ordinal, 0),
        inArray(pageChunk.language, ["de", "en"] satisfies Language[]),
      ),
    )
    .groupBy(pageChunk.language);
  const total = rows.reduce((sum, r) => sum + Number(r.n), 0);
  const languages = rows
    .filter((r) => Number(r.n) >= total / 10)
    .sort((a, b) => Number(b.n) - Number(a.n))
    .map((r) => r.language as Language);
  if (wikiLanguageCache.size >= COUNTS_MAX) wikiLanguageCache.clear();
  wikiLanguageCache.set(organizationId, { languages, at: Date.now() });
  return languages;
}

async function termWeights(
  db: Database,
  principal: Principal,
  scope: SearchScope,
  terms: string[],
): Promise<TermWeights> {
  if (!terms.length) return { weights: [], specificity: [], total: 0, common: [] };
  // The corpus is what every member of the workspace can read (published pages in open, active spaces), so the
  // counts are shared by all callers and nothing private or restricted ever shapes anyone's results. A caller
  // without wiki access (a notes-only key) gets counts over their own scope instead.
  const shared = hasScope(principal, "wiki:read");
  const corpus = shared ? sharedWikiPages(db, principal.organizationId) : visiblePages(principal, scope);
  const scopeKey = shared
    ? `wiki:${principal.organizationId}`
    : createHash("sha1")
        .update(JSON.stringify([principal.organizationId, [...scope.readable].sort(), scope.memoryOnly]))
        .digest("base64url");
  const chunks = (tx: Database, matching?: string) =>
    tx
      .select({ one: sql`1` })
      .from(pageChunk)
      .innerJoin(page, eq(page.id, pageChunk.pageId))
      .where(
        and(
          corpus,
          gte(pageChunk.ordinal, 0),
          matching ? sql`${pageChunk.tsv} @@ to_tsquery('simple', ${matching})` : undefined,
        ),
      );
  let total = recalled(scopeKey);
  if (total === undefined) {
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(chunks(db).as("c"));
    total = Number(row?.n ?? 0);
    rememberCount(scopeKey, total);
  }
  // Counting stops at the common share: beyond it the exact number changes nothing that matters.
  const cap = Math.max(1, Math.ceil(total * RANKING.commonTermShare));
  const queries = terms.map((t) => prefixTsQuery([t]));
  const missing = terms.flatMap((t, i) => {
    const q = queries[i];
    return q && recalled(`${scopeKey}\u0001${t}`) === undefined ? [{ t, q }] : [];
  });
  if (missing.length) {
    const counts = await db.transaction(async (tx) => {
      // As in the keyword lane: the full-text index, not a scan of every chunk.
      await tx.execute(sql`set local enable_seqscan = off`);
      const out: number[] = [];
      for (const { q } of missing) {
        const matching = chunks(tx as unknown as Database, q).limit(cap);
        const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(matching.as("m"));
        out.push(Number(row?.n ?? 0));
      }
      return out;
    });
    missing.forEach(({ t }, i) => rememberCount(`${scopeKey}\u0001${t}`, counts[i] ?? 0));
  }
  const frequency = terms.map((t, i) => (queries[i] ? (recalled(`${scopeKey}\u0001${t}`) ?? 0) : 0));
  const common = frequency.map((f) => total > 0 && f >= cap);
  return {
    weights: frequency.map((f) => Math.log(1 + Math.max(total, 1) / Math.max(f, 1))),
    specificity: frequency.map((f) => Math.log(Math.max(total, 1) / Math.max(f, 1))),
    total,
    common: common.every(Boolean) ? common.map(() => false) : common,
  };
}

// Recent query vectors: typing the same query again (or paging) should not re-run the model.
const queryVectors = new Map<string, number[]>();

/**
 * Vectors of the queries; null for all when the model fails. Each is embedded on its own: in a batch, padding
 * moves a local model's vector slightly (cosine 0.996), enough to change a query's result by what it is sent with.
 */
async function queryVectorsOf(
  embedder: EmbeddingProvider,
  queries: string[],
): Promise<Array<number[] | null>> {
  const keyOf = (q: string) => `${embedder.model}\u0000${q}`;
  const missing = queries.filter((q) => !queryVectors.has(keyOf(q)));
  if (missing.length) {
    try {
      const vectors = await Promise.all(missing.map((q) => embedder.embed([q], "query")));
      missing.forEach((q, i) => {
        const vector = vectors[i]?.[0];
        if (!vector) return;
        if (queryVectors.size >= 256) queryVectors.delete(queryVectors.keys().next().value as string);
        queryVectors.set(keyOf(q), vector);
      });
    } catch (error) {
      reportEmbedderFailure(error);
      return queries.map(() => null);
    }
  }
  return queries.map((q) => queryVectors.get(keyOf(q)) ?? null);
}

/** The same-language bias is a property of the e5 family; other models are left uncorrected. */
const languageBias = (model: string) => (/e5/i.test(model) ? RANKING.crossLingualBoost : 0);

type VectorCandidate = { id: string; pageId: string; similarity: number };

/**
 * Nearest chunks (or title rows) by cosine similarity. When the query's language is known, chunks in that
 * language and the other chunks are searched separately (each through the HNSW index), so content in another
 * language still gets candidates in a large wiki, and their similarity is corrected for the model's
 * same-language bias. Titles are few and short: one scan of twice the candidates, corrected afterwards.
 */
async function vectorLane(
  db: Database,
  visible: SQL,
  embedder: EmbeddingProvider,
  vector: number[],
  queryLanguage: Language | null,
  titles = false,
): Promise<VectorCandidate[]> {
  const dims = sql.raw(String(Math.trunc(embedder.dimensions)));
  // Same expression and constant predicate as the HNSW expression index, so the planner can use it.
  const distance = sql<number>`(${pageChunk.embedding}::vector(${dims})) <=> ${`[${vector.join(",")}]`}::vector(${dims})`;
  const base = and(
    visible,
    sql`${pageChunk.embeddingDims} = ${dims}`,
    eq(pageChunk.embeddingModel, embedder.model),
    // A constant, so the planner can use the partial HNSW index of title rows (see setup.ts).
    titles ? sql`${pageChunk.ordinal} = ${sql.raw(String(TITLE_ORDINAL))}` : gte(pageChunk.ordinal, 0),
  );
  const limit = titles ? 2 * RANKING.titleVectorCandidates : RANKING.vectorCandidates;
  const run = (tx: Database, language?: SQL) =>
    tx
      .select({
        id: pageChunk.id,
        pageId: pageChunk.pageId,
        language: pageChunk.language,
        distance: distance.mapWith(Number),
      })
      .from(pageChunk)
      .innerJoin(page, eq(page.id, pageChunk.pageId))
      .where(and(base, language))
      .orderBy(distance)
      .limit(limit);
  const bias = languageBias(embedder.model);
  const split = Boolean(queryLanguage && bias);
  const other: Language = queryLanguage === "de" ? "en" : "de";
  const groups = async (tx: Database) =>
    split && titles
      ? [(await run(tx)).map((r) => (r.language === other ? { ...r, distance: r.distance - bias } : r))]
      : split
        ? [
            await run(tx, sql`${pageChunk.language} is distinct from ${other}`),
            (await run(tx, eq(pageChunk.language, other))).map((r) => ({
              ...r,
              distance: r.distance - bias,
            })),
          ]
        : [await run(tx)];
  const caps = searchCapabilities();
  const rows = (
    caps.iterativeScan
      ? await db.transaction(async (tx) => {
          // Permission filters are applied during the index scan; keep scanning until enough rows pass them.
          await tx.execute(sql`set local hnsw.iterative_scan = relaxed_order`);
          await tx.execute(sql`set local hnsw.ef_search = 100`);
          return groups(tx as unknown as Database);
        })
      : await groups(db)
  ).flat();
  // relaxed_order may return rows slightly out of order.
  rows.sort((a, b) => a.distance - b.distance);
  return rows
    .filter((r) => titles || 1 - r.distance >= RANKING.minSimilarity)
    .map((r) => ({ id: r.id, pageId: r.pageId, similarity: 1 - r.distance }));
}

type SemanticCandidate = VectorCandidate & { semantic: number };

/**
 * Chunks ordered by their similarity plus `titleBlend` times the similarity of their page's title, and cut
 * at `similarityWindow` (scaled by the blend) below the best. A passage in a page whose title is about the
 * question outranks an equally close passage elsewhere: short everyday questions name a topic, and the title
 * says what the page is about. Titles not among the nearest count as the farthest title that is.
 */
function semanticCandidates(chunks: VectorCandidate[], titles: VectorCandidate[]): SemanticCandidate[] {
  const blend = titles.length ? RANKING.titleBlend : 0;
  const titleOf = new Map<string, number>();
  for (const t of titles) titleOf.set(t.pageId, Math.max(titleOf.get(t.pageId) ?? 0, t.similarity));
  const farthest = Math.min(...titles.map((t) => t.similarity));
  const scored = chunks
    .map((c) => ({ ...c, semantic: c.similarity + blend * (titleOf.get(c.pageId) ?? farthest) }))
    .sort((a, b) => b.semantic - a.semantic);
  const floor = (scored[0]?.semantic ?? 0) - RANKING.similarityWindow * (1 + blend);
  return scored.filter((c) => c.semantic >= floor);
}

/** The nearest titles above `minSimilarity`, cut at `titleSimilarityWindow` below the best, best first. */
function nearestTitles(titles: VectorCandidate[]): VectorCandidate[] {
  const sorted = [...titles].sort((a, b) => b.similarity - a.similarity);
  const floor = Math.max(RANKING.minSimilarity, (sorted[0]?.similarity ?? 0) - RANKING.titleSimilarityWindow);
  return sorted.filter((t) => t.similarity >= floor);
}

type KeywordCandidate = {
  id: string;
  pageId: string;
  score: number;
  /** Share of the query the chunk contains, each term weighted by how rare it is (`TermWeights`). */
  coverage: number;
  /** Identifiers from the query the chunk contains exactly. */
  identifiers: number;
};

const matches = (term: string) => sql`(${pageChunk.tsv} @@ to_tsquery('simple', ${term}))`;

/** SQL for the sum of the weights of the `terms` that `hit` finds; empty terms count as missing. */
function weightedSum(terms: string[], weights: number[], hit: (term: string) => SQL): SQL<number> {
  const parts = terms.flatMap((t, i) => {
    const w = weights[i];
    return t && w ? [sql`(case when ${hit(t)} then ${sql.raw(String(w))} else 0 end)`] : [];
  });
  return parts.length ? sql<number>`(${sql.join(parts, sql` + `)})` : sql<number>`(0::float8)`;
}

/** The weighted share (0 to 1) of `terms` that `hit` finds. */
function weightedShare(terms: string[], weights: number[], hit: (term: string) => SQL): SQL<number> {
  const total = weights.reduce((a, b) => a + b, 0);
  return total > 0
    ? sql<number>`(${weightedSum(terms, weights, hit)} / ${sql.raw(String(total))})`
    : sql<number>`(0::float8)`;
}

async function keywordLane(
  db: Database,
  visible: SQL,
  query: string,
  terms: string[],
  weights: TermWeights,
  identifiers: string[],
  strict: boolean,
): Promise<KeywordCandidate[]> {
  const prefix = prefixTsQuery(terms);
  if (!prefix && !identifiers.length) return [];
  // Words on a large share of the pages ("robot" in a robotics company) add to a match but do not make one.
  const required = strict ? terms.filter((_, i) => !weights.common[i]) : terms;
  const anyTerm = sql`to_tsquery('simple', ${prefix ?? ""})`;
  const anyRequired = prefixTsQuery(required);
  const exact = sql`websearch_to_tsquery('simple', ${query})`;
  const count = (queries: SQL[]) =>
    queries.length
      ? sql<number>`(${sql.join(
          queries.map((q) => sql`(${pageChunk.tsv} @@ ${q})::int`),
          sql` + `,
        )})`
      : sql<number>`0`;
  const covered = count(
    required
      .map((t) => prefixTsQuery([t]))
      .filter((t): t is string => Boolean(t))
      .map((t) => sql`to_tsquery('simple', ${t})`),
  );
  const coverage = weightedShare(
    terms.map((t) => prefixTsQuery([t]) ?? ""),
    weights.weights,
    matches,
  );
  const identifierQueries = identifiers.map((t) => sql`websearch_to_tsquery('simple', ${t})`);
  const identifierHits = count(identifierQueries);
  // In a longer question one shared word is noise: require half of the terms that are not common.
  const minCoverage =
    strict && required.length >= 3 ? Math.ceil(required.length * RANKING.keywordMinCoverage) : 1;
  // Every row the conditions below accept matches this one tsquery, which the GIN index answers in one scan:
  // any term, or for longer questions any combination of (up to) three of them.
  const termsQuery =
    minCoverage > 1 ? atLeastTsQuery(required, Math.min(minCoverage, 3)) : (anyRequired ?? prefix);
  const indexable = sql`${pageChunk.tsv} @@ (${sql.join(
    [termsQuery ? sql`to_tsquery('simple', ${termsQuery})` : exact, ...identifierQueries],
    sql` || `,
  )})`;
  // Coverage first (on the scale of one point per term), then exact identifiers, then an exact match of the
  // whole query, then density.
  const score = sql<number>`${coverage} * ${sql.raw(String(Math.max(terms.length, 1)))} + 2 * ${identifierHits} + case when ${pageChunk.tsv} @@ ${exact} then 0.5 else 0 end + ts_rank_cd(${pageChunk.tsv}, ${anyTerm}, 1)`;
  const select = (tx: Database) =>
    tx
      .select({
        id: pageChunk.id,
        pageId: pageChunk.pageId,
        score: score.mapWith(Number),
        coverage: coverage.mapWith(Number),
        identifiers: identifierHits.mapWith(Number),
      })
      .from(pageChunk)
      .innerJoin(page, eq(page.id, pageChunk.pageId))
      .where(
        and(
          visible,
          indexable,
          sql`((${pageChunk.tsv} @@ to_tsquery('simple', ${anyRequired ?? prefix ?? ""}) and ${covered} >= ${minCoverage}) or ${pageChunk.tsv} @@ ${exact} or ${identifierHits} > 0)`,
        ),
      )
      .orderBy(desc(score))
      .limit(RANKING.keywordCandidates);
  // The planner rates the bitmap scan of the full-text index far too expensive for queries of several terms
  // and reads every chunk instead (33-150 ms instead of 5-13 ms at 25k chunks); not for this statement.
  const rows = await db.transaction(async (tx) => {
    await tx.execute(sql`set local enable_seqscan = off`);
    return select(tx as unknown as Database);
  });
  return rows;
}

const likePattern = (term: string) => `%${term.replace(/[\\%_]/g, "\\$&")}%`;

type ScoredPage = { id: string; score: number };

/**
 * Pages by how much of the query their title covers (terms weighted by rarity). A term counts when the title
 * contains it (short terms as a whole word) or, with pg_trgm, contains a word close to it (typos); the whole
 * query may also resemble the title.
 */
async function titleLane(
  db: Database,
  visible: SQL,
  query: string,
  terms: string[],
  weights: number[],
  limit: number,
): Promise<ScoredPage[]> {
  const trigram = searchCapabilities().trigram;
  const lowerQuery = query.toLowerCase();
  // Typo tolerance for words of five letters and more: shorter ones resemble too many others, and "2027" is
  // not a misspelt "2023", nor "E122" one of "E121".
  const fuzzy = (t: string) => trigram && t.length >= 5 && !/\d/.test(t);
  // A whole query can resemble a title only when it is about as short as one; long questions never do, and
  // comparing them with every candidate title is what made them slow.
  const titleLike = trigram && lowerQuery.split(/\s+/).length <= MAX_TITLE_QUERY_WORDS;
  const scoring = (title: SQL) => {
    const termHit = (t: string) =>
      t.length < 4
        ? sql`${title} ~ ${`(^|[^[:alnum:]])${t}($|[^[:alnum:]])`}`
        : fuzzy(t)
          ? sql`(${title} like ${likePattern(t)} or word_similarity(${t}, ${title}) >= 0.6)`
          : sql`${title} like ${likePattern(t)}`;
    const contained = weightedShare(terms, weights, termHit);
    const similar = titleLike ? sql`word_similarity(${lowerQuery}, ${title})` : sql`0`;
    return {
      score: sql<number>`greatest(${contained}, ${similar})`,
      accepted: sql`(${contained} >= 0.5 or ${similar} >= 0.5)`,
    };
  };

  // Terms of one or two letters have no trigram to look up; a query made only of them is cheap to score.
  const indexed = terms.filter((t) => t.length >= 3);
  if (!trigram || !indexed.length) {
    const { score, accepted } = scoring(sql`lower(${page.title})`);
    const rows = await db
      .select({ id: page.id, score: score.mapWith(Number) })
      .from(page)
      .where(and(visible, accepted))
      .orderBy(desc(score))
      .limit(limit);
    return rows.map((r) => ({ id: r.id, score: Math.min(1, r.score) }));
  }

  // Candidates first: every accepted title passes one of these tests, which the trigram index answers (LIKE,
  // and `<%` at the threshold set below). The planner underrates word_similarity per row and would rather
  // score every visible title (40-150 ms at 5,000 pages instead of 1-5 ms); `offset 0` keeps it from merging
  // the subquery, and sequential scans are off for this one statement. (A title matching only through one-
  // or two-letter terms is left out; those make up half of a query only in rare cases.)
  const own = sql`lower(${page.title})`;
  const candidates = sql.join(
    [
      ...indexed.map((t) => sql`${own} like ${likePattern(t)}`),
      ...terms.filter(fuzzy).map((t) => sql`${t} <% ${own}`),
      ...(titleLike ? [sql`${lowerQuery} <% ${own}`] : []),
    ],
    sql` or `,
  );
  const { score, accepted } = scoring(sql.raw("c.title"));
  const result = await db.transaction(async (tx) => {
    // Single words need 0.6 (see termHit); only a whole title-like query is accepted from 0.5.
    await tx.execute(sql.raw(`set local pg_trgm.word_similarity_threshold = ${titleLike ? 0.5 : 0.6}`));
    await tx.execute(sql`set local enable_seqscan = off`);
    return tx.execute(
      sql`select c.id, ${score} as score
          from (select ${page.id} as id, ${own} as title from ${page} where ${candidates} offset 0) c
          join ${page} on ${page.id} = c.id
          where ${visible} and ${accepted}
          order by score desc
          limit ${limit}`,
    );
  });
  const rows = (result as unknown as { rows: Array<{ id: string; score: number | string }> }).rows;
  return rows.map((r) => ({ id: r.id, score: Math.min(1, Number(r.score)) }));
}

type ChunkScore = { id: string; score: number };
type PageAggregate = { id: string; score: number; chunks: ChunkScore[]; evidence: HitEvidence };

/**
 * Chunk-level RRF over the vector, keyword and identifier lanes, rolled up to pages, plus the title lanes.
 * A keyword match votes with the (rarity-weighted) share of the query it covers, so a passage that shares
 * one common word with the question does not count like one that answers it; the lexical title vote scales
 * the same way, so "zebra" in a title does not outvote a passage that matches every term.
 */
function rankPages(
  vector: VectorCandidate[],
  keyword: KeywordCandidate[],
  titles: ScoredPage[],
  titleVectors: VectorCandidate[],
): PageAggregate[] {
  const pageOf = new Map<string, string>();
  for (const c of [...vector, ...keyword]) pageOf.set(c.id, c.pageId);
  const identified = keyword
    .filter((c) => c.identifiers > 0)
    .sort((a, b) => b.identifiers - a.identifiers || b.score - a.score);
  const fused = reciprocalRankFusion([
    { ids: vector.map((c) => c.id), weight: RANKING.vectorWeight },
    {
      ids: keyword.map((c) => c.id),
      scores: keyword.map((c) => c.score),
      weight: RANKING.keywordWeight,
      ...(RANKING.keywordCoverageVote ? { votes: keyword.map((c) => (c.identifiers ? 1 : c.coverage)) } : {}),
    },
    {
      ids: identified.map((c) => c.id),
      scores: identified.map((c) => c.identifiers),
      weight: RANKING.identifierWeight,
    },
  ]);
  const pages = new Map<string, PageAggregate>();
  const entry = (id: string) => {
    let p = pages.get(id);
    if (!p) {
      p = {
        id,
        score: 0,
        chunks: [],
        evidence: {
          similarity: null,
          coverage: 0,
          identifier: false,
          title: 0,
          titleSimilarity: null,
          chance: null,
          rerank: null,
        },
      };
      pages.set(id, p);
    }
    return p;
  };
  for (const { id, score } of fused) entry(pageOf.get(id) as string).chunks.push({ id, score });
  for (const c of vector) {
    const e = entry(c.pageId).evidence;
    e.similarity = Math.max(e.similarity ?? 0, c.similarity);
  }
  for (const c of keyword) {
    const e = entry(c.pageId).evidence;
    e.coverage = Math.max(e.coverage, c.coverage);
    e.identifier ||= c.identifiers > 0;
  }
  for (const p of pages.values()) {
    const [best = 0, ...rest] = p.chunks.map((c) => c.score);
    p.score = best + RANKING.supportWeight * rest.slice(0, 2).reduce((a, b) => a + b, 0);
  }
  const titleRanks = competitionRanks(titles.map((t) => t.score));
  titles.forEach((t, index) => {
    const p = entry(t.id);
    p.evidence.title = t.score;
    p.score += (RANKING.titleWeight * t.score) / (RRF_K + (titleRanks[index] ?? index + 1));
  });
  titleVectors.forEach((t, index) => {
    const p = entry(t.pageId);
    p.evidence.titleSimilarity = t.similarity;
    p.score += RANKING.titleVectorWeight / (RRF_K + index + 1);
  });
  return [...pages.values()].sort((a, b) => b.score - a.score);
}

/**
 * How well a hit answers the query, from the evidence that found it: an exact identifier, a title that covers
 * the query, most of the query's words in one passage (words that rarely meet by chance), or (with a
 * calibrated model) close meaning make a hit strong; a hit with none of these and only distant meaning is
 * weak. A cross-encoder score, when there is one, can confirm or rule out a hit. `calibrated`: the
 * similarity thresholds fit the embedding model.
 */
export function strengthOf(e: HitEvidence, calibrated: boolean): HitStrength {
  const similarity = calibrated ? (e.similarity ?? 0) : 0;
  const telling = e.coverage >= STRENGTH.strongCoverage && (e.chance ?? 0) <= STRENGTH.strongChance;
  const lexical = e.identifier || e.title >= 0.99 || telling;
  let strength: HitStrength =
    lexical || similarity >= STRENGTH.strongSimilarity
      ? "strong"
      : similarity >= STRENGTH.weakSimilarity ||
          e.coverage >= STRENGTH.partialCoverage ||
          e.title >= 0.5 ||
          (!calibrated && e.similarity !== null)
        ? "partial"
        : "weak";
  if (e.rerank !== null) {
    if (e.rerank >= STRENGTH.strongRerank) strength = "strong";
    else if (e.rerank <= STRENGTH.weakRerank && !lexical) strength = "weak";
  }
  return strength;
}

/**
 * Per page, the share of the query its best chunk covers together with the title (terms weighted by rarity),
 * and how many readable chunks would contain those words by chance. Computed for the candidate hits,
 * independent of what the keyword lane kept, so the strength signal sees every match.
 */
async function pageCoverage(
  db: Database,
  pageIds: string[],
  terms: string[],
  weights: TermWeights,
): Promise<Map<string, { coverage: number; chance: number }>> {
  const queries = terms.map((t) => prefixTsQuery([t]) ?? "");
  if (!pageIds.length || !queries.some(Boolean)) return new Map();
  // Each chunk's text with the title, built once; which terms it contains comes back as a string of 0s and 1s.
  const docs = db
    .select({
      pageId: pageChunk.pageId,
      doc: sql`(${pageChunk.tsv} || to_tsvector('simple', ${page.title}))`.as("doc"),
    })
    .from(pageChunk)
    .innerJoin(page, eq(page.id, pageChunk.pageId))
    .where(inArray(pageChunk.pageId, pageIds))
    .as("d");
  const flags = queries.map((q) =>
    q ? sql`(case when ${docs.doc} @@ to_tsquery('simple', ${q}) then '1' else '0' end)` : sql`'0'`,
  );
  const rows = await db
    .select({ pageId: docs.pageId, hits: sql<string>`concat(${sql.join(flags, sql`, `)})` })
    .from(docs);
  const totalWeight = weights.weights.reduce((x, y) => x + y, 0);
  const best = new Map<string, { coverage: number; specific: number }>();
  for (const r of rows) {
    let covered = 0;
    let specific = 0;
    for (let i = 0; i < queries.length; i++) {
      if (r.hits[i] !== "1") continue;
      covered += weights.weights[i] ?? 0;
      specific += weights.specificity[i] ?? 0;
    }
    const coverage = totalWeight > 0 ? covered / totalWeight : 0;
    const current = best.get(r.pageId);
    if (
      !current ||
      coverage > current.coverage ||
      (coverage === current.coverage && specific > current.specific)
    )
      best.set(r.pageId, { coverage, specific });
  }
  // Independent words: expected chunks with all of them = chunks x product of their shares.
  return new Map(
    [...best].map(([id, b]) => [id, { coverage: b.coverage, chance: weights.total * Math.exp(-b.specific) }]),
  );
}

type ChunkRow = { id: string; pageId: string; ordinal: number; headingPath: string; content: string };

async function loadChunks(
  db: Database,
  ids: string[],
  firstOfPages: string[],
): Promise<Map<string, ChunkRow>> {
  if (!ids.length && !firstOfPages.length) return new Map();
  const rows = await db
    .select({
      id: pageChunk.id,
      pageId: pageChunk.pageId,
      ordinal: pageChunk.ordinal,
      headingPath: pageChunk.headingPath,
      content: pageChunk.content,
    })
    .from(pageChunk)
    .where(
      or(
        ids.length ? inArray(pageChunk.id, ids) : undefined,
        firstOfPages.length
          ? and(inArray(pageChunk.pageId, firstOfPages), eq(pageChunk.ordinal, 0))
          : undefined,
      ),
    );
  return new Map(rows.map((r) => [r.id, r]));
}

type PageRow = SearchPageRef & { content: Parameters<typeof outlineOf>[0] };

async function loadPages(db: Database, ids: string[]): Promise<Map<string, PageRow>> {
  if (!ids.length) return new Map();
  const rows = await db
    .select({
      id: page.id,
      title: page.title,
      icon: page.icon,
      spaceId: page.spaceId,
      spaceName: space.name,
      spaceSlug: space.slug,
      spaceColor: space.color,
      spaceIcon: space.icon,
      isPrivate: sql<boolean>`${space.kind} = 'personal'`,
      isMemory: page.isMemory,
      status: page.status,
      updatedAt: page.updatedAt,
      review: reviewStateSql,
      content: page.content,
    })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .leftJoin(pageReview, eq(pageReview.pageId, page.id))
    .where(inArray(page.id, ids));
  return new Map(rows.map((r) => [r.id, { ...r, url: pageUrl(r.id) }]));
}

export const pageUrl = (id: string) => `${env.APP_URL}/pages/${id}`;

function anchorFor(content: PageRow["content"], headingPath: string): string | null {
  const heading = headingPath.split(HEADING_SEPARATOR).at(-1);
  if (!heading) return null;
  const wanted = fold(heading.trim());
  return outlineOf(content).find((o) => fold(o.text) === wanted)?.id ?? null;
}

/**
 * Re-scores the strongest chunks of the candidate pages with the cross-encoder and reorders the pages by
 * their best chunk. Pages the cross-encoder did not see keep their order behind the ones it did.
 */
async function rerankPages(
  reranker: Reranker,
  query: string,
  ranked: PageAggregate[],
  titles: Map<string, string>,
  chunks: Map<string, ChunkRow>,
): Promise<PageAggregate[] | null> {
  const pairs: Array<{ page: PageAggregate; chunk: ChunkRow }> = [];
  for (const p of ranked) {
    for (const c of p.chunks.slice(0, 2)) {
      const chunk = chunks.get(c.id);
      if (chunk && pairs.length < RANKING.rerankDepth) pairs.push({ page: p, chunk });
    }
  }
  if (!pairs.length) return null;
  let scores: number[];
  try {
    scores = await reranker.score(
      query,
      pairs.map(({ page: p, chunk }) =>
        [titles.get(p.id) ?? "", chunk.headingPath, chunk.content].filter(Boolean).join("\n"),
      ),
    );
  } catch (error) {
    reportRerankerFailure(error);
    return null;
  }
  const best = new Map<string, { score: number; chunk: string }>();
  pairs.forEach(({ page: p, chunk }, i) => {
    const score = scores[i] ?? Number.NEGATIVE_INFINITY;
    const current = best.get(p.id);
    if (!current || score > current.score) best.set(p.id, { score, chunk: chunk.id });
  });
  const seen = ranked.filter((p) => best.has(p.id));
  for (const p of seen) {
    const b = best.get(p.id) as { score: number; chunk: string };
    p.evidence.rerank = b.score;
    // The cross-encoder's favourite passage leads.
    p.chunks.sort((x, y) => (x.id === b.chunk ? -1 : y.id === b.chunk ? 1 : 0));
  }
  const hybridRank = new Map(seen.map((p, i) => [p.id, i + 1]));
  const byRerank = [...seen].sort((a, b) => (b.evidence.rerank ?? 0) - (a.evidence.rerank ?? 0));
  const blended = new Map(
    byRerank.map((p, i) => [
      p.id,
      1 / (RANKING.rerankK + (hybridRank.get(p.id) ?? 0)) + RANKING.rerankWeight / (RANKING.rerankK + i + 1),
    ]),
  );
  seen.sort((a, b) => (blended.get(b.id) ?? 0) - (blended.get(a.id) ?? 0));
  return [...seen, ...ranked.filter((p) => !best.has(p.id))];
}

/** What one phrasing found: its candidate pages, clear matches first, with their strength. */
type VariantResult = {
  ranked: PageAggregate[];
  strength: Map<string, HitStrength>;
  /** Which lanes found each chunk. */
  lanes: Map<string, Set<"v" | "k">>;
  terms: string[];
  reranked: boolean;
};

type VariantContext = {
  db: Database;
  visible: SQL;
  embedder: EmbeddingProvider | null;
  reranker: Reranker | null;
  /** Pages kept per phrasing; they are ordered by strength before anything is cut to the limit. */
  pool: number;
  calibrated: boolean;
};

async function searchVariant(
  ctx: VariantContext,
  query: string,
  vector: number[] | null,
  weights: TermWeights,
): Promise<VariantResult> {
  const { db, visible, embedder, reranker, pool } = ctx;
  const terms = queryTerms(query);
  const identifiers = identifierTokens(query);
  const language = detectLanguage(query);
  const [chunkVectors, titleVectors, strictKeywordHits, titleHits] = await Promise.all([
    embedder && vector ? vectorLane(db, visible, embedder, vector, language) : Promise.resolve([]),
    embedder && vector ? vectorLane(db, visible, embedder, vector, language, true) : Promise.resolve([]),
    keywordLane(db, visible, query, terms, weights, identifiers, true),
    titleLane(db, visible, query, terms, weights.weights, RANKING.titleCandidates),
  ]);
  const vectorHits = semanticCandidates(chunkVectors, titleVectors);
  const titleVectorHits = nearestTitles(titleVectors);
  // Without vectors there is nothing else to provide recall: loosen the keyword match rather than show nothing.
  const keywordHits =
    !vector && new Set(strictKeywordHits.map((c) => c.pageId)).size < 3
      ? await keywordLane(db, visible, query, terms, weights, identifiers, false)
      : strictKeywordHits;
  let ranked = rankPages(vectorHits, keywordHits, titleHits, titleVectorHits).slice(
    0,
    reranker ? Math.max(pool, RANKING.rerankDepth) : pool,
  );
  const lanes = new Map<string, Set<"v" | "k">>();
  for (const c of vectorHits) lanes.set(c.id, new Set(["v"]));
  for (const c of keywordHits) (lanes.get(c.id) ?? lanes.set(c.id, new Set()).get(c.id))?.add("k");
  if (!ranked.length) return { ranked, strength: new Map(), lanes, terms, reranked: false };

  let reranked = false;
  if (reranker) {
    const [chunks, titles] = await Promise.all([
      loadChunks(
        db,
        ranked.flatMap((p) => p.chunks.slice(0, 2).map((c) => c.id)),
        [],
      ),
      db
        .select({ id: page.id, title: page.title })
        .from(page)
        .where(
          inArray(
            page.id,
            ranked.map((p) => p.id),
          ),
        ),
    ]);
    const order = await rerankPages(
      reranker,
      query,
      ranked,
      new Map(titles.map((t) => [t.id, t.title])),
      chunks,
    );
    if (order) {
      ranked = order;
      reranked = true;
    }
  }
  ranked = ranked.slice(0, pool);
  const coverage = await pageCoverage(
    db,
    ranked.map((p) => p.id),
    terms,
    weights,
  );
  for (const p of ranked) {
    const c = coverage.get(p.id);
    if (!c) continue;
    p.evidence.coverage = Math.max(p.evidence.coverage, c.coverage);
    p.evidence.chance = c.chance;
  }
  const strength = new Map(ranked.map((p) => [p.id, strengthOf(p.evidence, ctx.calibrated)]));
  const tier = (p: PageAggregate) => TIER[strength.get(p.id) ?? "weak"];
  // Clear matches first; the sort is stable, so the fused order stands within a tier.
  if (RANKING.strengthOrder) ranked = [...ranked].sort((a, b) => tier(b) - tier(a));
  return { ranked, strength, lanes, terms, reranked };
}

type MergedHit = { page: PageAggregate; strength: HitStrength; variant: number };

const STRENGTHS: HitStrength[] = ["weak", "partial", "strong"];

/**
 * One list from the lists of several phrasings of the same question. A page takes the evidence (passages,
 * strength) of the phrasing that found it best. Its strength may rise at most one level above what the
 * person's own query found for it (not among the query's candidates: at most weak), so alternatives can
 * confirm a page but never make up a clear match: more phrasings mean more chance hits, and an honest
 * "nothing matches clearly" matters more. Order: that strength, then the best evidence of any phrasing (a
 * page one phrasing found clearly is not buried under pages all of them found loosely), then RRF over the
 * phrasings' lists. With one phrasing the order is that phrasing's order.
 */
export function mergeVariants(results: VariantResult[]): MergedHit[] {
  const merged = new Map<string, MergedHit & { best: number; score: number; rank: number }>();
  results.forEach((r, variant) => {
    r.ranked.forEach((p, index) => {
      const tier = TIER[r.strength.get(p.id) ?? "weak"];
      const score = 1 / (RANKING.variantK + index + 1);
      const current = merged.get(p.id);
      if (!current) {
        merged.set(p.id, { page: p, strength: "weak", variant, best: tier, score, rank: index });
        return;
      }
      current.score += score;
      if (tier > current.best || (tier === current.best && index < current.rank))
        Object.assign(current, { page: p, variant, best: tier, rank: index });
    });
  });
  const own = results[0]?.strength;
  const hits = [...merged.entries()].map(([id, m]) => {
    const query = own?.has(id) ? TIER[own.get(id) as HitStrength] : -1;
    const tier = results.length > 1 ? Math.max(0, query, Math.min(m.best, query + 1)) : m.best;
    return { ...m, strength: STRENGTHS[tier] as HitStrength };
  });
  return hits
    .sort((a, b) => TIER[b.strength] - TIER[a.strength] || b.best - a.best || b.score - a.score)
    .map(({ page: p, strength, variant }) => ({ page: p, strength, variant }));
}

/** The query and the distinct alternatives worth searching, each trimmed like the query. */
function phrasingsOf(input: SearchInput): string[] {
  const clean = (q: string) => q.trim().slice(0, MAX_QUERY_LENGTH);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const q of [input.query, ...(input.alternatives ?? [])].map(clean)) {
    const key = fold(q).replace(/\s+/g, " ");
    if (seen.has(key) || (out.length && q.length < MIN_QUERY_LENGTH)) continue;
    seen.add(key);
    out.push(q);
    if (out.length > MAX_ALTERNATIVES) break;
  }
  return out;
}

/**
 * Hybrid search with the search mode actually used (the API shows a notice when it is keyword-only). With
 * `alternatives`, every phrasing is searched in the same scope and the lists are merged (`mergeVariants`).
 */
export async function runSearch(
  db: Database,
  principal: Principal,
  input: SearchInput,
): Promise<SearchResult> {
  const phrasings = phrasingsOf(input);
  const query = phrasings[0] ?? "";
  const limit = clampLimit(input.limit, 10, 50);
  const scope =
    query.length < MIN_QUERY_LENGTH ? null : await scopeFor(db, principal, input.spaceId, input.scope);
  // Read your writes: pages saved moments ago are indexed now instead of waiting for the worker.
  if (scope) await indexPendingWrites(db, principal.organizationId, scope.readable);
  const embedder = await getEmbedder({ wait: false });
  const [vectors, weights] = await Promise.all([
    embedder && scope ? queryVectorsOf(embedder, phrasings) : phrasings.map(() => null),
    scope ? Promise.all(phrasings.map((q) => termWeights(db, principal, scope, queryTerms(q)))) : null,
  ]);
  const mode = vectors[0] || (embedder && !scope) ? "hybrid" : "keyword";
  if (!scope || !weights) return { hits: [], mode, reranked: false };
  const ctx: VariantContext = {
    db,
    visible: input.updatedAfter
      ? (and(visiblePages(principal, scope), gte(page.updatedAt, input.updatedAfter)) as SQL)
      : visiblePages(principal, scope),
    embedder,
    reranker: input.rerank === false ? null : await getReranker({ wait: false }),
    // Asking for fewer results returns the first ones of a longer list instead of a differently ordered one.
    pool: Math.max(limit, RANKING.strengthPool),
    calibrated: Boolean(embedder && /e5/i.test(embedder.model)),
  };
  const results = await Promise.all(
    phrasings.map((q, i) => searchVariant(ctx, q, vectors[i] ?? null, weights[i] as TermWeights)),
  );
  const ranked = mergeVariants(results).slice(0, limit);
  if (!ranked.length) return { hits: [], mode, reranked: false };

  const [chunks, pages] = await Promise.all([
    loadChunks(
      db,
      ranked.flatMap((h) => h.page.chunks.slice(0, RANKING.maxPassages).map((c) => c.id)),
      ranked.filter((h) => !h.page.chunks.length).map((h) => h.page.id),
    ),
    loadPages(
      db,
      ranked.map((h) => h.page.id),
    ),
  ]);
  const firstChunk = new Map([...chunks.values()].filter((c) => c.ordinal === 0).map((c) => [c.pageId, c]));
  // Words of every phrasing are marked, so a passage found through a translation shows why.
  const terms = [...new Set(results.flatMap((r) => r.terms))];

  const hits: SearchHit[] = [];
  for (const { page: p, strength, variant } of ranked) {
    const row = pages.get(p.id);
    if (!row) continue;
    const { content, ...ref } = row;
    const lanes = results[variant]?.lanes;
    const matchOf = (id: string): MatchKind => {
      const l = lanes?.get(id);
      return l?.has("v") && l.has("k") ? "both" : l?.has("v") ? "semantic" : "keyword";
    };
    // Passages: the page's strongest chunks; a page found by its title alone shows its beginning.
    const best = Math.max(0, ...p.chunks.map((c) => c.score));
    const picked = p.chunks.length
      ? p.chunks
          .filter((c, i) => i === 0 || c.score >= best * RANKING.passageCutoff)
          .slice(0, RANKING.maxPassages)
          .map((c) => chunks.get(c.id))
      : [firstChunk.get(p.id)];
    const passages: SearchPassage[] = picked
      .filter((c): c is ChunkRow => Boolean(c))
      .map((c) => ({
        headingPath: c.headingPath,
        anchor: anchorFor(content, c.headingPath),
        text: c.content,
        highlights: highlightRanges(c.content, terms),
        match: p.chunks.length ? matchOf(c.id) : p.evidence.titleSimilarity !== null ? "semantic" : "keyword",
      }));
    hits.push({
      page: ref,
      passages,
      score: Number(p.score.toFixed(6)),
      strength,
      ...(input.explain ? { evidence: { ...p.evidence, variant } } : {}),
    });
  }
  return { hits, mode, reranked: results.some((r) => r.reranked) };
}

/** Title suggestions for the command palette: prefix matches first, then contained words, then look-alikes. */
export async function runSuggest(
  db: Database,
  principal: Principal,
  input: { query: string; limit?: number; scope?: SearchArea },
): Promise<SearchPageRef[]> {
  const query = input.query.trim().slice(0, 200).toLowerCase();
  if (!query) return [];
  const scope = await scopeFor(db, principal, undefined, input.scope);
  if (!scope) return [];
  const title = sql`lower(${page.title})`;
  const escaped = query.replace(/[\\%_]/g, "\\$&");
  const terms = queryTerms(query);
  const allTerms = terms.length
    ? sql.join(
        terms.map((t) => sql`${title} like ${likePattern(t)}`),
        sql` and `,
      )
    : sql`false`;
  const trigram = searchCapabilities().trigram;
  const similar = trigram ? sql`word_similarity(${query}, ${title})` : sql`0`;
  const rank = sql<number>`case
    when ${title} like ${`${escaped}%`} then 0
    when ${title} like ${`% ${escaped}%`} then 1
    when ${title} like ${`%${escaped}%`} then 2
    when ${allTerms} then 3
    else 4 end`;
  const rows = await db
    .select({
      id: page.id,
      title: page.title,
      icon: page.icon,
      spaceId: page.spaceId,
      spaceName: space.name,
      spaceSlug: space.slug,
      spaceColor: space.color,
      spaceIcon: space.icon,
      isPrivate: sql<boolean>`${space.kind} = 'personal'`,
      isMemory: page.isMemory,
      status: page.status,
      updatedAt: page.updatedAt,
    })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(
      and(
        visiblePages(principal, scope),
        sql`(${title} like ${`%${escaped}%`} or ${allTerms}${trigram ? sql` or ${similar} >= 0.45` : sql``})`,
      ),
    )
    .orderBy(rank, desc(similar), desc(page.updatedAt))
    .limit(clampLimit(input.limit, 8, 20));
  return rows.map((r) => ({ ...r, url: pageUrl(r.id) }));
}
