Owned by the search agent: chunking, embeddings, indexing worker, hybrid query (see ARCHITECTURE.md › Search).

## How a search runs (`query.ts`)

1. Scope: the caller's readable spaces for the area (`scope.ts`). Every lane below filters on it in SQL.
2. Read your writes: pages saved moments ago in those spaces are indexed inline (`indexPendingWrites`).
3. Term weights: how many chunks of the shared wiki (published pages in open, active spaces: what every
   member can read; a notes-only key counts its own scope) contain each query term, cached ten minutes. Rare
   terms weigh more; terms in a fifth of the chunks or more ("robot" in a robotics company) never make a
   keyword match on their own (`termWeights`).
4. Lanes, each limited to visible pages:
   - vector: e5 cosine over chunks, same-language and other-language chunks searched separately with the
     e5 same-language bias corrected (`language.ts`, `RANKING.crossLingualBoost`);
   - title vectors: every page has a title row in `page_chunk` (ordinal -1, no text) with a vector of the
     title alone. Chunks are ordered by their similarity plus half their title's (`semanticCandidates`), and
     the nearest titles vote on their own. Short everyday questions name a topic; the title says it best;
   - keyword: `simple` full text with prefix terms, a minimum share of the informative terms, scored by
     rarity-weighted coverage, and exact identifier tokens ("E122", "wg-quick") as their own vote (`terms.ts`);
   - title: rarity-weighted share of query terms in the title, typo-tolerant with pg_trgm.
5. Reciprocal rank fusion to pages; a keyword match votes in proportion to the (weighted) share of the query
   it covers. Optional cross-encoder rerank (`rerank.ts`, `SEARCH_RERANK=local`).
6. Each hit gets a `strength` (strong / partial / weak, `strengthOf`) from its evidence. Word overlap only
   counts as strong when the matched words would meet in less than one readable passage by chance
   (`evidence.chance`). The best 20 pages are ordered by strength, then by fused rank, before the result is cut
   to the limit, so a smaller limit returns the first hits of the same list. All hits weak = the wiki
   probably does not answer the query.
7. Alternatives (`SearchInput.alternatives`, up to three; the MCP tools and `GET /search?alt[]=` take them
   from AI callers): every phrasing runs steps 3 to 6 on its own, in the same scope, and the lists are merged
   (`mergeVariants`). A page keeps the passages of the phrasing that found it best; its strength may rise at
   most one level above what the query itself found for it (not among the query's candidates: weak), so
   more phrasings cannot make up clear matches. Order: that strength, then the best uncapped strength, then
   RRF over the phrasings. Each phrasing is embedded on its own (batching moves a local model's vectors).

Without a model (loading, down, `EMBEDDING_PROVIDER=none`) the result has `mode: "keyword"`.

## Measuring

- `node packages/core/src/search/eval.ts [--show] [--json=out.json] [--only=hybrid|keyword] [--ranking='{…}']`
  Seeds the demo workspace in memory and runs `eval-cases.ts`. Dev and held-out split are reported
  separately; tune only against dev (`--show` lists dev misses only). The `colloquial` group (short everyday
  questions written without looking at the pages) is the closest to real use and is far below the rest:
  report it on its own. `--dump=hits.json` writes every hit with its evidence for offline calibration.
  `--alternatives` runs everything again with the phrasings an AI would add (`eval-alternatives.ts`:
  translation plus one rephrasing, written from the question alone; `=1` only the translation).
- `node packages/core/src/search/bench.ts [--pages=4000] [--explain] [--reindex] [--reembed] [--rebuild] [--alternatives=N]`
  Synthetic workspace (thousands of pages, mixed permissions, private notes) in `.data/search/bench`:
  latency per caller and scope, query plans, re-index time while searching. `--db=postgres://…` runs it
  against a real Postgres.
