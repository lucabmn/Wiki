import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { queryTerms, highlightRanges } from "@octavo/core/search/terms";
import { m } from "@octavo/i18n/messages";
import type { AppOutputs } from "@octavo/api";
import { buttonClass } from "@octavo/ui/button";
import { EmptyState } from "@octavo/ui/empty-state";
import { Select } from "@octavo/ui/select";
import { Skeleton } from "@octavo/ui/skeleton";
import { SpaceTile } from "@octavo/ui/space-tile";
import {
  BookOpen,
  Brain,
  Info,
  LockKey,
  MagnifyingGlass,
  SealCheck,
  SpinnerGap,
  Stack,
} from "@phosphor-icons/react";
import { keepPreviousData, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { timeAgo } from "#/lib/format.ts";
import { orpc } from "#/lib/orpc.ts";
import { PageTile, placeName } from "#/features/notes/marks.tsx";
import { ReportMissing } from "#/features/ai/report-missing.tsx";
import { HighlightedText } from "./highlighted-text.tsx";
import {
  MIN_QUERY,
  SCOPE_OPTIONS,
  type SearchParams,
  type SearchScope,
  searchQueryOptions,
  selectOptions,
  UPDATED_OPTIONS,
  type UpdatedFilter,
} from "./search-params.ts";

const SCOPE_ICONS: Record<(typeof SCOPE_OPTIONS)[number]["value"], ReactNode> = {
  all: <Stack size={16} className="text-subtle" />,
  wiki: <BookOpen size={16} className="text-subtle" />,
  private: <LockKey size={16} weight="bold" className="text-[var(--space-plum)]" />,
  memory: <Brain size={16} weight="bold" className="text-[var(--space-plum)]" />,
};
import { snippet } from "./snippet.ts";

type Hit = AppOutputs["search"]["query"]["hits"][number];
type Match = Hit["passages"][number]["match"];

const MATCH_LABEL: Record<Match, () => string> = {
  semantic: m.search_match_semantic,
  keyword: m.search_match_keyword,
  both: m.search_match_both,
};

const ITEM = "[data-search-item]";

/** Arrow keys walk the results (and back up into the field); Enter follows the focused link. */
function moveFocus(
  from: Element | null,
  root: HTMLElement | null,
  step: 1 | -1,
  input: HTMLInputElement | null,
) {
  const items = [...(root?.querySelectorAll<HTMLElement>(ITEM) ?? [])];
  if (!items.length) return;
  const index = from ? items.indexOf(from as HTMLElement) : -1;
  const next = index + step;
  if (next < 0) input?.focus();
  else items[Math.min(next, items.length - 1)]?.focus();
}

export function SearchScreen({ params }: { params: SearchParams }) {
  const navigate = useNavigate({ from: "/search" });
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState(params.q ?? "");
  const q = params.q?.trim() ?? "";
  const { data: allSpaces } = useSuspenseQuery(orpc.space.list.queryOptions());
  const query = useQuery({ ...searchQueryOptions(params), placeholderData: keepPreviousData });

  // Typing searches as you go (debounced); the URL stays the source of truth.
  useEffect(() => {
    const next = draft.trim();
    if (next === q) return;
    const timer = setTimeout(() => {
      void navigate({ search: (prev) => ({ ...prev, q: next || undefined }), replace: true });
    }, 220);
    return () => clearTimeout(timer);
  }, [draft, q, navigate]);

  // Back/forward or a link from elsewhere changes the URL: follow it (adjusting state during render).
  const [syncedQ, setSyncedQ] = useState(q);
  if (syncedQ !== q) {
    setSyncedQ(q);
    if (draft.trim() !== q) setDraft(q);
  }

  const setFilter = (patch: Partial<SearchParams>) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const onInputKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void navigate({ search: (prev) => ({ ...prev, q: draft.trim() || undefined }), replace: true });
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus(null, listRef.current, 1, inputRef.current);
    }
  };

  const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    moveFocus(document.activeElement, listRef.current, event.key === "ArrowDown" ? 1 : -1, inputRef.current);
  };

  const filtersActive = Boolean(params.space || params.updated || params.scope);
  const shared = useMemo(() => allSpaces.filter((s) => s.kind === "standard"), [allSpaces]);
  const spaces = params.scope === "private" || params.scope === "memory" ? [] : shared;
  const spaceOptions = useMemo(
    () => [
      { value: "all", label: m.search_filter_all_spaces() },
      ...shared.map((s) => ({ value: s.id, label: s.name })),
    ],
    [shared],
  );
  const setScope = (value: string) => {
    const scope = value === "all" ? undefined : (value as SearchScope);
    setFilter({ scope, ...(scope === "private" || scope === "memory" ? { space: undefined } : {}) });
  };

  const hits = q.length >= MIN_QUERY ? query.data?.hits : undefined;
  const loading = q.length >= MIN_QUERY && !query.data && query.isFetching;
  const stale = query.isPlaceholderData || (query.isFetching && Boolean(query.data));

  return (
    <>
      <TopBar crumbs={[{ label: m.nav_search() }]} />
      <div className="mx-auto w-full max-w-5xl px-4 pt-8 pb-24 sm:px-6 md:px-8 md:pt-10">
        <form role="search" onSubmit={(e) => e.preventDefault()} className="group relative">
          <MagnifyingGlass
            size={20}
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-subtle group-focus-within:text-muted"
          />
          <input
            ref={inputRef}
            type="search"
            name="q"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onInputKey}
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            placeholder={m.search_input_placeholder()}
            aria-label={m.search_input_aria()}
            aria-controls="search-results"
            className="h-12 w-full rounded-lg border border-line bg-raised pr-12 pl-12 text-md text-fg outline-none transition-[border-color] duration-(--dur-fast) placeholder:text-subtle hover:border-line-strong focus-visible:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 [&::-webkit-search-cancel-button]:hidden"
          />
          {query.isFetching ? (
            <SpinnerGap
              size={18}
              aria-hidden
              className="absolute top-1/2 right-4 -translate-y-1/2 animate-spin text-subtle motion-reduce:animate-none"
            />
          ) : null}
        </form>

        <div className="mt-8 grid gap-8 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-10">
          <aside aria-label={m.search_filters_aria()} className="md:sticky md:top-20 md:self-start">
            <div className="grid grid-cols-2 gap-2 md:hidden">
              <Select
                aria-label={m.search_filter_show()}
                value={params.scope ?? "all"}
                options={selectOptions(SCOPE_OPTIONS)}
                onValueChange={setScope}
                className={spaces.length ? "col-span-2" : undefined}
              />
              {spaces.length ? (
                <Select
                  aria-label={m.search_filter_space()}
                  value={params.space ?? "all"}
                  options={spaceOptions}
                  onValueChange={(v) => setFilter({ space: v === "all" ? undefined : v })}
                />
              ) : null}
              <Select
                aria-label={m.search_filter_updated()}
                value={params.updated ?? "any"}
                options={selectOptions(UPDATED_OPTIONS)}
                onValueChange={(v) => setFilter({ updated: v === "any" ? undefined : (v as UpdatedFilter) })}
              />
            </div>
            <div className="hidden md:block">
              <FilterGroup label={m.search_filter_show()}>
                {SCOPE_OPTIONS.map((o) => (
                  <FilterOption
                    key={o.value}
                    active={(params.scope ?? "all") === o.value}
                    onSelect={() => setScope(o.value)}
                    label={o.label()}
                    leading={SCOPE_ICONS[o.value]}
                  />
                ))}
              </FilterGroup>
              {spaces.length ? (
                <FilterGroup label={m.search_filter_space()} className="mt-7">
                  <FilterOption
                    active={!params.space}
                    onSelect={() => setFilter({ space: undefined })}
                    label={m.search_filter_all_spaces()}
                  />
                  {spaces.map((s) => (
                    <FilterOption
                      key={s.id}
                      active={params.space === s.id}
                      onSelect={() => setFilter({ space: s.id })}
                      label={s.name}
                      leading={<SpaceTile color={s.color} icon={s.icon} size={18} />}
                    />
                  ))}
                </FilterGroup>
              ) : null}
              <FilterGroup label={m.search_filter_updated()} className="mt-7">
                {UPDATED_OPTIONS.map((o) => (
                  <FilterOption
                    key={o.value}
                    active={(params.updated ?? "any") === o.value}
                    onSelect={() => setFilter({ updated: o.value === "any" ? undefined : o.value })}
                    label={o.label()}
                  />
                ))}
              </FilterGroup>
            </div>
          </aside>

          <div
            id="search-results"
            ref={listRef}
            onKeyDown={onListKey}
            aria-busy={query.isFetching}
            className="min-w-0"
          >
            {q.length < MIN_QUERY ? (
              <EmptyState className="py-10" title={m.search_empty_start()} />
            ) : loading ? (
              <ResultsSkeleton />
            ) : query.isError && !hits ? (
              <EmptyState
                className="py-10"
                title={m.search_error_title()}
                description={m.search_error_description()}
                action={
                  <button
                    type="button"
                    className={buttonClass("secondary")}
                    onClick={() => void query.refetch()}
                  >
                    {m.common_try_again()}
                  </button>
                }
              />
            ) : hits && hits.length === 0 ? (
              <EmptyState
                className="py-10"
                title={m.search_none_title({ query: q })}
                description={filtersActive ? undefined : m.search_none_description()}
                action={
                  filtersActive ? (
                    <button
                      type="button"
                      className={buttonClass("secondary")}
                      onClick={() => setFilter({ scope: undefined, space: undefined, updated: undefined })}
                    >
                      {m.search_none_reset()}
                    </button>
                  ) : (
                    <ReportMissing key={q} question={q} />
                  )
                }
              />
            ) : hits ? (
              <div className={stale ? "opacity-70 transition-opacity duration-(--dur)" : undefined}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <p className="text-sm text-muted" aria-live="polite">
                    {hits.every((hit) => hit.strength === "weak")
                      ? m.search_results_weak()
                      : m.search_results_count({ count: hits.length })}
                  </p>
                  {hits.every((hit) => hit.strength === "weak") && !filtersActive ? (
                    <ReportMissing key={q} question={q} />
                  ) : null}
                </div>
                {query.data?.mode === "keyword" ? <KeywordOnlyNotice /> : null}
                <ol className="flex flex-col gap-2">
                  {hits.map((hit) => (
                    <SearchResult key={hit.page.id} hit={hit} query={q} />
                  ))}
                </ol>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}

function FilterGroup({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className={className}>
      <p id={id} className="mb-1.5 px-2 text-xs font-medium text-subtle">
        {label}
      </p>
      <ul className="flex flex-col gap-px">{children}</ul>
    </div>
  );
}

function FilterOption({
  active,
  label,
  leading,
  onSelect,
}: {
  active: boolean;
  label: string;
  leading?: ReactNode;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        aria-pressed={active}
        onClick={onSelect}
        className={`relative flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm transition-colors duration-(--dur-fast) ${
          active ? "bg-active font-medium text-fg" : "text-muted hover:bg-hover hover:text-fg"
        }`}
      >
        {active ? (
          <span aria-hidden className="absolute top-2 bottom-2 -left-1 w-0.5 rounded-full bg-mark" />
        ) : null}
        {leading}
        <span className="truncate">{label}</span>
      </button>
    </li>
  );
}

function KeywordOnlyNotice() {
  return (
    <div className="mb-4 flex items-start gap-2.5 rounded-md border border-line bg-raised px-3 py-2.5 text-sm text-muted">
      <Info size={16} className="mt-0.5 shrink-0 text-subtle" aria-hidden />
      <p>
        <ParaglideMessage
          message={m.search_keyword_only}
          markup={{
            link: ({ children }) => (
              <Link
                to="/settings/search"
                className="text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg"
              >
                {children}
              </Link>
            ),
          }}
        />
      </p>
    </div>
  );
}

function SearchResult({ hit, query }: { hit: Hit; query: string }) {
  const { page } = hit;
  const terms = useMemo(() => queryTerms(query), [query]);
  const title = page.title || m.common_untitled();
  return (
    <li className="rounded-lg border border-transparent px-3 py-3 transition-colors duration-(--dur-fast) has-[a:hover]:border-line sm:px-4">
      <div className="flex items-start gap-3">
        <PageTile page={page} size={22} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <Link
            to="/pages/$pageId"
            params={{ pageId: page.id }}
            data-search-item
            className="block rounded-sm text-md font-medium text-fg hover:underline hover:decoration-line-strong hover:underline-offset-4"
          >
            {page.icon ? <span className="mr-1.5">{page.icon}</span> : null}
            <HighlightedText text={title} ranges={highlightRanges(title, terms)} />
          </Link>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-subtle">
            <span>{placeName(page)}</span>
            {page.review === "verified" ? (
              <span className="inline-flex items-center gap-1 text-success">
                <SealCheck size={13} weight="fill" aria-hidden />
                {m.ai_review_verified()}
              </span>
            ) : null}
            <span>
              <ParaglideMessage
                message={m.search_result_updated}
                inputs={{ when: timeAgo(page.updatedAt) }}
                markup={{
                  time: ({ children }) => (
                    <time dateTime={new Date(page.updatedAt).toISOString()}>{children}</time>
                  ),
                }}
              />
            </span>
          </p>
          {hit.passages.length ? (
            <ul className="mt-2.5 flex flex-col gap-1">
              {hit.passages.slice(0, 2).map((p, i) => {
                const s = snippet(p.text, p.highlights);
                return (
                  <li key={`${p.headingPath}-${i}`}>
                    <Link
                      to="/pages/$pageId"
                      params={{ pageId: page.id }}
                      hash={p.anchor ?? undefined}
                      data-search-item
                      className="group -mx-2 block rounded-md border-l-2 border-line px-2.5 py-1.5 transition-colors duration-(--dur-fast) hover:border-line-strong hover:bg-hover focus-visible:bg-hover"
                    >
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 truncate text-xs text-subtle">
                          {p.headingPath || m.search_result_introduction()}
                        </span>
                        <span className="shrink-0 text-xs text-subtle opacity-0 transition-opacity duration-(--dur-fast) group-hover:opacity-100 group-focus-visible:opacity-100 max-sm:hidden">
                          {MATCH_LABEL[p.match]()}
                        </span>
                      </span>
                      <span className="mt-0.5 line-clamp-3 text-sm leading-relaxed text-muted">
                        {s.clippedStart ? "… " : null}
                        <HighlightedText text={s.text} ranges={s.highlights} />
                        {s.clippedEnd ? " …" : null}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function ResultsSkeleton() {
  return (
    <div aria-label={m.search_results_loading_aria()} className="flex flex-col gap-6 pt-7">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex gap-3 px-3">
          <Skeleton className="size-[22px] shrink-0" />
          <div className="flex-1">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="mt-2 h-3 w-1/4" />
            <Skeleton className="mt-4 h-3 w-full" />
            <Skeleton className="mt-2 h-3 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  );
}
