import { m } from "@octavo/i18n/messages";
import { orpc } from "#/lib/orpc.ts";

// Labels are message functions: these tables are built once, the text is resolved when it is rendered.
export const UPDATED_OPTIONS = [
  { value: "any", label: m.search_updated_any },
  { value: "week", label: m.search_updated_week },
  { value: "month", label: m.search_updated_month },
  { value: "year", label: m.search_updated_year },
] as const;

export type UpdatedFilter = "week" | "month" | "year";

/** What a search covers; without one it is the shared wiki plus the person's own notes and memory. */
export type SearchScope = "wiki" | "private" | "memory";

export const SCOPE_OPTIONS = [
  { value: "all", label: m.search_scope_all },
  { value: "wiki", label: m.search_scope_wiki },
  { value: "private", label: m.nav_notes },
  { value: "memory", label: m.nav_memory },
] as const;

/** A table above as `Select` options in the current language. */
export const selectOptions = <T extends string>(options: ReadonlyArray<{ value: T; label: () => string }>) =>
  options.map((o) => ({ value: o.value, label: o.label() }));

/** `/search?q=&scope=&space=&updated=`; anything unknown is dropped. */
export type SearchParams = { q?: string; scope?: SearchScope; space?: string; updated?: UpdatedFilter };

const UPDATED = new Set<string>(["week", "month", "year"]);
const SCOPES = new Set<string>(["wiki", "private", "memory"]);

export function validateSearchParams(raw: Record<string, unknown>): SearchParams {
  const out: SearchParams = {};
  if (typeof raw.q === "string" && raw.q.trim()) out.q = raw.q.slice(0, 500);
  if (typeof raw.scope === "string" && SCOPES.has(raw.scope)) out.scope = raw.scope as SearchScope;
  // A space filter narrows the shared wiki; it means nothing inside the private area.
  if (typeof raw.space === "string" && raw.space && (out.scope ?? "wiki") === "wiki") {
    out.space = raw.space.slice(0, 64);
  }
  if (typeof raw.updated === "string" && UPDATED.has(raw.updated)) out.updated = raw.updated as UpdatedFilter;
  return out;
}

export const MIN_QUERY = 2;
export const RESULT_LIMIT = 20;

export function searchQueryOptions(params: SearchParams) {
  const q = params.q?.trim() ?? "";
  return orpc.search.query.queryOptions({
    input: {
      q,
      limit: RESULT_LIMIT,
      ...(params.scope ? { scope: params.scope } : {}),
      ...(params.space ? { spaceId: params.space } : {}),
      ...(params.updated ? { updated: params.updated } : {}),
    },
    enabled: q.length >= MIN_QUERY,
  });
}
