import type { Database } from "@octavo/db";
import { assert, canManageWorkspace } from "../access.ts";
import { appendAudit, type RequestMeta } from "../audit.ts";
import type { Principal } from "../principal.ts";
import { reindexAll } from "./indexer.ts";
import { runSearch, runSuggest } from "./query.ts";

export { MAX_ALTERNATIVES, wikiLanguages } from "./query.ts";
export type { Language } from "./language.ts";
import type { SearchArea } from "./scope.ts";
import type { SearchHit, SearchInput, SearchPageRef, SearchResult } from "./types.ts";

export type {
  HitStrength,
  MatchKind,
  SearchHit,
  SearchInput,
  SearchMode,
  SearchPageRef,
  SearchPassage,
  SearchResult,
} from "./types.ts";
export { searchStatus, type SearchStatus } from "./status.ts";
export { SEARCH_AREAS, type SearchArea } from "./scope.ts";

/** Hybrid search (vector + full-text, RRF), restricted to what `principal` may read. */
export async function searchPages(
  db: Database,
  principal: Principal,
  input: SearchInput,
): Promise<SearchHit[]> {
  return (await runSearch(db, principal, input)).hits;
}

/** Like `searchPages`, plus whether semantic search took part (`hybrid`) or only keywords (`keyword`). */
export function searchWithMode(
  db: Database,
  principal: Principal,
  input: SearchInput,
): Promise<SearchResult> {
  return runSearch(db, principal, input);
}

/** Fast title lookup for the command palette. */
export async function suggestPages(
  db: Database,
  principal: Principal,
  input: { query: string; limit?: number; scope?: SearchArea },
): Promise<SearchPageRef[]> {
  return runSuggest(db, principal, input);
}

/** Queues every page of the caller's workspace for re-indexing (admins only). */
export async function reindexWorkspace(
  db: Database,
  principal: Principal,
  meta?: RequestMeta,
): Promise<{ queued: number }> {
  assert(canManageWorkspace(principal), "access.admin_only", "Only workspace admins can re-index search.");
  const queued = await reindexAll(db, principal.organizationId);
  await appendAudit(
    db,
    principal,
    {
      action: "search.reindex",
      target: { type: "workspace", id: principal.organizationId },
      metadata: { queued },
    },
    meta,
  );
  return { queued };
}
