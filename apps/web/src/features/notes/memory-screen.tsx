import { m } from "@octavo/i18n/messages";
import { Button, buttonClass } from "@octavo/ui/button";
import { cx } from "@octavo/ui/cx";
import { EmptyState } from "@octavo/ui/empty-state";
import { Select } from "@octavo/ui/select";
import { Switch } from "@octavo/ui/switch";
import { toast } from "@octavo/ui/toast";
import { Tooltip } from "@octavo/ui/tooltip";
import {
  ArrowUp,
  Brain,
  DownloadSimple,
  Eye,
  EyeSlash,
  MagnifyingGlass,
  ShieldCheck,
  SpinnerGap,
} from "@phosphor-icons/react";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { PrivateMark } from "./marks.tsx";
import { type MemoryPatch, withKind, withoutMemory, withPatch, withPinnedPatch } from "./memory-cache.ts";
import { ActiveFilters, FilterButton } from "./memory-filters.tsx";
import { LastConversation } from "./memory-handoff.tsx";
import { MemoryImportSheet } from "./memory-import.tsx";
import { MemoryIndexSheet } from "./memory-index-sheet.tsx";
import { type KindChip, KindChips } from "./memory-kinds.tsx";
import { useMemoryLive } from "./memory-live.ts";
import { MemoryOptIn } from "./memory-opt-in.tsx";
import {
  isFiltered,
  KIND_FILTERS,
  type Memory,
  type MemoryKind,
  type MemoryKindFilter,
  type MemoryPage,
  type MemoryPages,
  type MemoryParams,
  type MemorySort,
  type MemoryTagCount,
  memoriesQuery,
  memoryClientsQuery,
  PINNED_LIMIT,
  pinnedMemoriesQuery,
} from "./memory-params.ts";
import { useMemorySettings } from "./memory-settings.tsx";
import { type EntryActions, MemoryList, MemorySkeleton, MemoryTimeline } from "./memory-timeline.tsx";

const sortOptions = (): { value: MemorySort; label: string }[] => [
  { value: "created", label: m.notes_sort_newest() },
  { value: "updated", label: m.notes_sort_updated() },
  { value: "title", label: m.notes_sort_title() },
];

const ALL = "all";
const NO_TAGS: MemoryTagCount[] = [];
const KIND_MUTATION = ["memory", "kind"];
const PATCH_MUTATION = ["memory", "patch"];

function MemorySwitch() {
  const { settings, setEnabled } = useMemorySettings();
  const id = useId();
  if (!settings) return null;
  const blocked = !settings.workspaceAiMemoryEnabled;
  const control = (
    <span className="flex items-center gap-2.5">
      <label htmlFor={id} className="text-sm text-muted">
        {blocked
          ? m.notes_switch_blocked()
          : settings.aiMemoryEnabled
            ? m.notes_switch_on()
            : m.notes_switch_off()}
      </label>
      <Switch
        id={id}
        aria-label={m.nav_memory()}
        checked={settings.aiMemoryEnabled && !blocked}
        disabled={blocked}
        onCheckedChange={setEnabled}
        className="[@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-2.5"
      />
    </span>
  );
  const tip = blocked
    ? m.notes_switch_tip_blocked()
    : settings.aiMemoryEnabled
      ? m.notes_switch_tip_on()
      : m.notes_switch_tip_off();
  return <Tooltip content={tip}>{control}</Tooltip>;
}

/** Top bar buttons: icon and word on wide screens, icon only (with its name for screen readers) on phones. */
const barButton = "[@media(pointer:coarse)]:h-10 max-sm:w-8 max-sm:px-0 [@media(pointer:coarse)]:max-sm:w-10";

/** Everything AI clients remembered about the person: when, of what kind, and what it links to. */
export function MemoryScreen({ params }: { params: MemoryParams }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate({ from: "/memory" });
  const { settings, undecided, pending: choosing, setEnabled } = useMemorySettings();
  const sort = params.sort ?? "created";
  const q = params.q ?? "";
  const [draft, setDraft] = useState(q);
  const [indexOpen, setIndexOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  const listOptions = memoriesQuery(params);
  const listKey = listOptions.queryKey;
  const list = useInfiniteQuery({ ...listOptions, placeholderData: keepPreviousData });
  // Pinned entries form their own group on top, unless the list is narrowed to pinned or hidden ones.
  const grouped = !params.show;
  const pinnedOptions = pinnedMemoriesQuery(params);
  const pinnedKey = pinnedOptions.queryKey;
  const pinnedQuery = useQuery({ ...pinnedOptions, enabled: grouped, placeholderData: keepPreviousData });
  const clients = useQuery(memoryClientsQuery);
  const clientOptions = useMemo(() => {
    const names = new Set<string>();
    for (const m of clients.data?.items ?? []) if (m.updatedVia) names.add(m.updatedVia);
    if (params.via) names.add(params.via);
    return [...names].sort().map((name) => ({ value: name, label: name }));
  }, [clients.data, params.via]);
  const tagSuggestions = clients.data?.tags ?? NO_TAGS;

  const setParams = (patch: Partial<MemoryParams>) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true, resetScroll: false });

  // Typing filters as you go (debounced); the URL stays the source of truth.
  useEffect(() => {
    const next = draft.trim();
    if (next === q) return;
    const timer = setTimeout(() => {
      void navigate({
        search: (prev) => ({ ...prev, q: next || undefined }),
        replace: true,
        resetScroll: false,
      });
    }, 200);
    return () => clearTimeout(timer);
  }, [draft, q, navigate]);

  // Back/forward changes the URL: follow it (adjusting state during render).
  const [syncedQ, setSyncedQ] = useState(q);
  if (syncedQ !== q) {
    setSyncedQ(q);
    if (draft.trim() !== q) setDraft(q);
  }

  const pages = list.data?.pages;
  const items = useMemo(() => pages?.flatMap((p) => p.items) ?? [], [pages]);
  const pinned = useMemo(() => (grouped ? (pinnedQuery.data?.items ?? []) : []), [grouped, pinnedQuery.data]);
  // Until the pinned group is in, pinned entries stay where they are, so nothing disappears and comes back.
  const timelineItems = useMemo(
    () => (grouped && pinnedQuery.data ? items.filter((m) => !m.pinned) : items),
    [grouped, pinnedQuery.data, items],
  );
  const onScreen = useMemo(() => [...pinned, ...timelineItems], [pinned, timelineItems]);
  const live = useMemoryLive({ items: onScreen, listRef, sentinelRef: topRef });

  /** After the person's own changes: refetch what is on screen once, and the AI's view when it opens next. */
  const refresh = (mutationKey?: string[]) => {
    live.markOwnChange();
    if (mutationKey && queryClient.isMutating({ mutationKey }) > 1) return;
    void queryClient.invalidateQueries({ queryKey: orpc.notes.memories.key() });
    void queryClient.resetQueries({ queryKey: orpc.notes.memoryIndex.key() });
  };

  const snapshot = async () => {
    live.markOwnChange();
    await Promise.all([
      queryClient.cancelQueries({ queryKey: listKey }),
      queryClient.cancelQueries({ queryKey: pinnedKey }),
    ]);
    return {
      list: queryClient.getQueryData<MemoryPages>(listKey),
      pinned: queryClient.getQueryData<MemoryPage>(pinnedKey),
    };
  };
  const rollback = (context: Awaited<ReturnType<typeof snapshot>> | undefined) => {
    if (context?.list) queryClient.setQueryData(listKey, context.list);
    if (context?.pinned) queryClient.setQueryData(pinnedKey, context.pinned);
  };

  const restore = useMutation({
    mutationFn: (id: string) => client.page.restore({ id }),
    onSuccess: () => toast.add({ title: m.notes_memory_toast_restored() }),
    onError: (error) =>
      toast.add({
        title: m.notes_memory_toast_not_restored(),
        description: errorMessage(error),
        type: "error",
      }),
    onSettled: () => {
      refresh();
      void queryClient.invalidateQueries({ queryKey: orpc.page.trashList.key() });
    },
  });

  const forget = useMutation({
    mutationFn: (memory: Memory) => client.notes.forget({ id: memory.id }),
    onMutate: async (memory) => {
      const context = await snapshot();
      queryClient.setQueryData<MemoryPages>(listKey, (data) => withoutMemory(data, memory.id));
      queryClient.setQueryData<MemoryPage>(pinnedKey, (data) =>
        data ? { ...data, items: data.items.filter((m) => m.id !== memory.id) } : data,
      );
      return context;
    },
    onSuccess: (_data, memory) =>
      toast.add({
        title: m.notes_memory_toast_deleted(),
        actionProps: { children: m.notes_memory_toast_undo(), onClick: () => restore.mutate(memory.id) },
      }),
    onError: (error, _memory, context) => {
      rollback(context);
      toast.add({
        title: m.notes_memory_toast_not_deleted(),
        description: errorMessage(error),
        type: "error",
      });
    },
    onSettled: () => {
      refresh();
      void queryClient.invalidateQueries({ queryKey: orpc.page.trashList.key() });
    },
  });

  const setKind = useMutation({
    mutationKey: KIND_MUTATION,
    mutationFn: ({ memory, kind }: { memory: Memory; kind: MemoryKind | null }) =>
      client.notes.setMemoryKind({ id: memory.id, kind }),
    onMutate: async ({ memory, kind }) => {
      const context = await snapshot();
      queryClient.setQueryData<MemoryPages>(listKey, (data) => withKind(data, memory.id, kind, params.kind));
      queryClient.setQueryData<MemoryPage>(pinnedKey, (data) =>
        data
          ? {
              ...data,
              items: data.items
                .map((m) => (m.id === memory.id ? { ...m, kind } : m))
                .filter((m) => !params.kind || (m.kind ?? "untyped") === params.kind),
            }
          : data,
      );
      return context;
    },
    onSuccess: (_data, { memory, kind }) => {
      // Only worth a word when the entry left the filtered list.
      if (params.kind && params.kind !== (kind ?? "untyped")) {
        toast.add({
          title: m.notes_kind_toast_changed({
            title: memory.title || m.common_untitled(),
            kind: kind ?? "untyped",
          }),
        });
      }
    },
    onError: (error, _input, context) => {
      rollback(context);
      toast.add({ title: m.notes_kind_toast_failed(), description: errorMessage(error), type: "error" });
    },
    onSettled: () => refresh(KIND_MUTATION),
  });

  const patch = useMutation({
    mutationKey: PATCH_MUTATION,
    // One after the other, so quick tag edits arrive in order.
    scope: { id: "memory-patch" },
    mutationFn: ({ memory, changes }: { memory: Memory; changes: MemoryPatch }) =>
      client.notes.updateMemory({ id: memory.id, ...changes }),
    onMutate: async ({ memory, changes }) => {
      const context = await snapshot();
      queryClient.setQueryData<MemoryPages>(listKey, (data) => withPatch(data, memory.id, changes, params));
      if (grouped) {
        queryClient.setQueryData<MemoryPage>(pinnedKey, (data) =>
          withPinnedPatch(data, memory, changes, params),
        );
      }
      return context;
    },
    onSuccess: (_data, { memory, changes }) => {
      const title = memory.title || m.common_untitled();
      // A word only where the entry left the list or the change is easy to miss.
      if (changes.hiddenFromAi !== undefined && params.show !== "hidden") {
        toast.add({
          title: changes.hiddenFromAi
            ? m.notes_memory_toast_hidden({ title })
            : m.notes_memory_toast_visible({ title }),
        });
      } else if (changes.pinned === false && params.show === "pinned") {
        toast.add({ title: m.notes_memory_toast_unpinned({ title }) });
      }
    },
    onError: (error, _input, context) => {
      rollback(context);
      toast.add({
        title: m.notes_memory_toast_not_changed(),
        description: errorMessage(error),
        type: "error",
      });
    },
    onSettled: () => refresh(PATCH_MUTATION),
  });

  const forgetMemory = forget.mutate;
  const kindMemory = setKind.mutate;
  const patchMemory = patch.mutate;
  const actions: EntryActions = useMemo(
    () => ({
      onDelete: (memory) => forgetMemory(memory),
      onKind: (memory, kind) => kindMemory({ memory, kind }),
      onPatch: (memory, changes) => patchMemory({ memory, changes }),
      onTag: (tag) =>
        void navigate({
          search: (prev) => ({ ...prev, tag: prev.tag === tag ? undefined : tag }),
          replace: true,
          resetScroll: false,
        }),
      activeTag: params.tag,
      tagSuggestions,
    }),
    [forgetMemory, kindMemory, patchMemory, navigate, params.tag, tagSuggestions],
  );

  const first = pages?.[0];
  const total = first?.total ?? 0;
  const kinds = first?.kinds;
  const allCount = kinds ? KIND_FILTERS.reduce((n, k) => n + kinds[k], 0) : 0;
  const filtering = isFiltered(params);
  const memoryOff = settings ? !settings.aiMemoryEnabled || !settings.workspaceAiMemoryEnabled : false;
  const hasAny = Boolean(first && (allCount > 0 || filtering));
  const pinnedTotal = pinnedQuery.data?.total ?? 0;

  const chips: KindChip[] = kinds
    ? [
        { value: null, count: allCount },
        ...KIND_FILTERS.filter((k) => kinds[k] > 0 || params.kind === k).map((k) => ({
          value: k as MemoryKindFilter,
          count: kinds[k],
        })),
      ]
    : [];

  const clearFilters = () => {
    setDraft("");
    void navigate({
      search: params.sort ? { sort: params.sort } : {},
      replace: true,
      resetScroll: false,
    });
  };

  const pinnedMore =
    pinnedTotal > PINNED_LIMIT ? (
      <button
        type="button"
        onClick={() => setParams({ show: "pinned" })}
        className="mt-1 ml-12 inline-flex h-8 items-center rounded-md px-2 text-sm text-muted hover:bg-hover hover:text-fg"
      >
        {m.notes_pinned_show_all({ count: pinnedTotal })}
      </button>
    ) : null;

  return (
    <>
      <TopBar
        crumbs={[{ label: m.nav_notes(), link: { to: "/notes" } }, { label: m.nav_memory() }]}
        actions={
          <>
            <Button
              variant="ghost"
              size="sm"
              aria-label={m.notes_import_open()}
              onClick={() => setImportOpen(true)}
              className={barButton}
            >
              <DownloadSimple size={16} />
              <span className="max-sm:hidden">{m.notes_import_open()}</span>
            </Button>
            {hasAny ? (
              <Button
                variant="ghost"
                size="sm"
                aria-label={m.notes_index_title()}
                onClick={() => setIndexOpen(true)}
                className={barButton}
              >
                <Eye size={16} />
                <span className="max-sm:hidden">{m.notes_index_title()}</span>
              </Button>
            ) : null}
            <Link
              to="/memory/privacy"
              aria-label={m.nav_memory_privacy()}
              className={buttonClass("ghost", "sm", barButton)}
            >
              <ShieldCheck size={16} />
              <span className="max-sm:hidden">{m.nav_memory_privacy()}</span>
            </Link>
          </>
        }
      />
      <div ref={topRef} aria-hidden className="h-0 scroll-mt-12" />
      <div className="mx-auto w-full max-w-4xl px-4 pt-12 pb-24 sm:px-6 md:px-10 md:pt-16">
        <header>
          <div className="flex items-center justify-between gap-4">
            <h1 className="font-display min-w-0 text-3xl text-fg md:text-4xl">{m.nav_memory()}</h1>
            <MemorySwitch />
          </div>
          <p className="mt-3 flex h-5 items-center gap-2 text-xs text-subtle">
            <PrivateMark label size={13} />
            {hasAny && total > 0 ? (
              <>
                <span aria-hidden className="text-line-strong">
                  ·
                </span>
                <span>{m.notes_entries_count({ count: total })}</span>
              </>
            ) : null}
          </p>
        </header>

        {undecided && hasAny ? (
          <MemoryOptIn compact pending={choosing} onChoose={setEnabled} className="mt-8" />
        ) : null}

        {hasAny && !filtering ? <LastConversation className="mt-8" /> : null}

        {hasAny ? (
          <div className="mt-8 flex flex-col gap-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="group relative min-w-0 flex-1">
                <MagnifyingGlass
                  size={16}
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-subtle group-focus-within:text-muted"
                />
                <input
                  type="search"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && draft) {
                      e.preventDefault();
                      setDraft("");
                    }
                  }}
                  enterKeyHint="search"
                  placeholder={m.notes_search_placeholder()}
                  aria-label={m.notes_search_placeholder()}
                  autoComplete="off"
                  spellCheck={false}
                  className="h-9 w-full rounded-md border border-line bg-raised pr-9 pl-9 text-sm text-fg outline-none transition-[border-color] duration-(--dur-fast) placeholder:text-subtle hover:border-line-strong focus-visible:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-0 [@media(pointer:coarse)]:h-10 [&::-webkit-search-cancel-button]:hidden"
                />
                {list.isFetching && !list.isFetchingNextPage && list.isPlaceholderData ? (
                  <SpinnerGap
                    size={14}
                    aria-hidden
                    className="absolute top-1/2 right-3 -translate-y-1/2 animate-spin text-subtle motion-reduce:animate-none"
                  />
                ) : null}
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 sm:flex">
                <Select<MemorySort>
                  aria-label={m.notes_sort_aria()}
                  value={sort}
                  onValueChange={(v) => setParams({ sort: v === "created" ? undefined : v })}
                  options={sortOptions()}
                  className="sm:w-36 [@media(pointer:coarse)]:h-10"
                />
                <Select
                  aria-label={m.notes_client_filter_aria()}
                  value={params.via ?? ALL}
                  onValueChange={(v) => setParams({ via: v === ALL ? undefined : v })}
                  options={[{ value: ALL, label: m.notes_client_filter_all() }, ...clientOptions]}
                  className="sm:w-36 [@media(pointer:coarse)]:h-10"
                />
                <FilterButton params={params} tags={first?.tags ?? []} onChange={setParams} />
              </div>
            </div>
            <KindChips
              chips={chips}
              value={params.kind ?? null}
              onChange={(kind) => setParams({ kind: kind ?? undefined })}
              className="-mx-4 overflow-x-auto px-4 py-0.5 [scrollbar-width:none] sm:-mx-6 sm:px-6 md:mx-0 md:flex-wrap md:overflow-visible md:px-0"
            />
            <ActiveFilters params={params} onChange={setParams} />
          </div>
        ) : null}

        <div className="mt-8">
          {/* "2 new": entries from an AI client arrived above while the person was further down. */}
          <div className="pointer-events-none sticky top-14 z-20 flex h-0 justify-center">
            {live.newCount > 0 ? (
              <button
                type="button"
                onClick={live.scrollToTop}
                className="pop-motion pointer-events-auto mt-2 inline-flex h-8 items-center gap-1.5 rounded-pill bg-ink px-3 text-sm font-medium text-on-ink shadow-pop [@media(pointer:coarse)]:h-10"
              >
                <ArrowUp size={14} weight="bold" aria-hidden />
                {m.notes_live_new({ count: live.newCount })}
              </button>
            ) : null}
          </div>
          <p aria-live="polite" className="sr-only">
            {live.arrived.size ? m.notes_live_new_entries({ count: live.arrived.size }) : ""}
          </p>
          {!first ? (
            list.isError ? (
              <div className="flex flex-col items-center gap-4 py-12 text-sm text-muted">
                {m.notes_memory_load_failed()}
                <Button onClick={() => void list.refetch()}>{m.common_try_again()}</Button>
              </div>
            ) : (
              <MemorySkeleton />
            )
          ) : items.length ? (
            <div
              ref={listRef}
              aria-busy={list.isPlaceholderData || undefined}
              className={cx("transition-opacity duration-(--dur)", list.isPlaceholderData && "opacity-60")}
            >
              {memoryOff && !undecided ? (
                <p className="mb-6 flex items-center gap-2 text-sm text-muted">
                  <EyeSlash size={16} aria-hidden className="shrink-0 text-subtle" />
                  {m.notes_memory_off_banner()}
                </p>
              ) : null}
              {sort === "title" ? (
                <MemoryList
                  items={timelineItems}
                  pinned={pinned}
                  pinnedMore={pinnedMore}
                  actions={actions}
                  arrived={live.arrived}
                />
              ) : (
                <MemoryTimeline
                  items={timelineItems}
                  pinned={pinned}
                  pinnedMore={pinnedMore}
                  sort={sort}
                  actions={actions}
                  arrived={live.arrived}
                />
              )}
              {list.hasNextPage ? (
                <div className="mt-6 flex justify-center">
                  <Button
                    variant="ghost"
                    disabled={list.isFetchingNextPage}
                    onClick={() => void list.fetchNextPage()}
                  >
                    {list.isFetchingNextPage
                      ? m.common_loading()
                      : m.notes_show_more_count({ count: total - items.length })}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : filtering ? (
            <EmptyState
              className="py-12"
              title={m.notes_memory_empty_filtered()}
              art={<MagnifyingGlass size={48} weight="thin" aria-hidden className="text-line-strong" />}
              action={<Button onClick={clearFilters}>{m.notes_filter_clear()}</Button>}
            />
          ) : undecided ? (
            <MemoryOptIn pending={choosing} onChoose={setEnabled} />
          ) : memoryOff ? (
            <EmptyState
              className="py-12"
              title={m.notes_memory_empty_off()}
              art={<Brain size={56} weight="thin" aria-hidden className="text-line-strong" />}
              action={
                <Button variant="ghost" onClick={() => setImportOpen(true)}>
                  <DownloadSimple size={16} />
                  {m.notes_import_open()}
                </Button>
              }
            />
          ) : (
            <EmptyState
              className="py-12"
              title={m.notes_memory_empty()}
              art={<Brain size={56} weight="thin" aria-hidden className="text-line-strong" />}
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Link to="/settings/integrations" className={buttonClass("secondary")}>
                    {m.notes_memory_connect()}
                  </Link>
                  <Button variant="ghost" onClick={() => setImportOpen(true)}>
                    <DownloadSimple size={16} />
                    {m.notes_import_open()}
                  </Button>
                </div>
              }
            />
          )}
        </div>
      </div>
      <MemoryIndexSheet open={indexOpen} onOpenChange={setIndexOpen} />
      <MemoryImportSheet
        open={importOpen}
        onOpenChange={setImportOpen}
        tagSuggestions={tagSuggestions}
        onImported={() => refresh()}
      />
    </>
  );
}
