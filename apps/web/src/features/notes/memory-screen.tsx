import { Button, buttonClass } from "@octavo/ui/button";
import { EmptyState } from "@octavo/ui/empty-state";
import { IconButton } from "@octavo/ui/icon-button";
import { Select } from "@octavo/ui/select";
import { Switch } from "@octavo/ui/switch";
import { toast } from "@octavo/ui/toast";
import { Tooltip } from "@octavo/ui/tooltip";
import { Brain, MagnifyingGlass, PencilSimple, Trash } from "@phosphor-icons/react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useState } from "react";
import { errorMessage } from "#/components/shell/network-status.tsx";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { MEMORY_NAME, NOTES_NAME, PrivateMark, ViaMark } from "./marks.tsx";
import { useMemorySettings } from "./memory-settings.tsx";

type Sort = "updated" | "created" | "title";
type Memory = Awaited<ReturnType<typeof client.notes.memories>>["items"][number];

const SORTS: { value: Sort; label: string }[] = [
  { value: "updated", label: "Last changed" },
  { value: "created", label: "Newest" },
  { value: "title", label: "Title" },
];

const ALL = "all";
const PAGE = 50;

/** Every client that wrote a memory, for the filter (one request, lists are short). */
const clientsQuery = orpc.notes.memories.queryOptions({ input: { limit: 200 }, staleTime: 60_000 });

function useDebounced(value: string, ms: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

function MemorySwitch() {
  const { settings, setEnabled } = useMemorySettings();
  const id = useId();
  if (!settings) return null;
  const blocked = !settings.workspaceAiMemoryEnabled;
  const control = (
    <span className="flex items-center gap-2.5">
      <label htmlFor={id} className="text-sm text-muted">
        {blocked ? "Off for this workspace" : settings.aiMemoryEnabled ? "On" : "Off"}
      </label>
      <Switch
        id={id}
        aria-label={MEMORY_NAME}
        checked={settings.aiMemoryEnabled && !blocked}
        disabled={blocked}
        onCheckedChange={setEnabled}
      />
    </span>
  );
  return blocked ? <Tooltip content="An admin turned AI memory off">{control}</Tooltip> : control;
}

function MemoryRow({ memory, sort, onDelete }: { memory: Memory; sort: Sort; onDelete: () => void }) {
  const title = memory.title || "Untitled";
  return (
    <li className="group/row relative flex items-start gap-2 py-3 [contain-intrinsic-size:auto_72px] [content-visibility:auto]">
      <Link
        to="/pages/$pageId"
        params={{ pageId: memory.id }}
        className="-mx-2 flex min-w-0 flex-1 flex-col gap-1 rounded-md px-2 py-1 transition-colors duration-(--dur-fast) hover:bg-hover"
      >
        <span className="truncate text-sm font-medium text-fg">{title}</span>
        {memory.firstLine ? (
          <span className="line-clamp-2 text-sm text-muted sm:line-clamp-1">{memory.firstLine}</span>
        ) : null}
        <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-subtle">
          <ViaMark via={memory.updatedVia} created={memory.createdVia === memory.updatedVia} />
          <TimeAgo date={sort === "created" ? memory.createdAt : memory.updatedAt} />
        </span>
      </Link>
      <span className="flex shrink-0 items-center gap-0.5 pt-1 opacity-0 transition-opacity duration-(--dur-fast) group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100">
        <Link
          to="/pages/$pageId"
          params={{ pageId: memory.id }}
          search={{ edit: 1 }}
          aria-label={`Edit ${title}`}
          title="Edit"
          className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-fg"
        >
          <PencilSimple size={16} />
        </Link>
        <IconButton label={`Delete ${title}`} onClick={onDelete}>
          <Trash size={16} />
        </IconButton>
      </span>
    </li>
  );
}

/** Everything AI clients remembered about the person: readable, editable, deletable, and switchable off. */
export function MemoryScreen() {
  const queryClient = useQueryClient();
  const { settings } = useMemorySettings();
  const [draft, setDraft] = useState("");
  const q = useDebounced(draft.trim(), 200);
  const [sort, setSort] = useState<Sort>("updated");
  const [via, setVia] = useState(ALL);
  const [limit, setLimit] = useState(PAGE);
  const input = { q: q || undefined, sort, via: via === ALL ? undefined : via, limit };
  const list = useQuery({
    ...orpc.notes.memories.queryOptions({ input }),
    placeholderData: keepPreviousData,
  });
  const clients = useQuery(clientsQuery);
  const clientOptions = useMemo(() => {
    const names = new Set<string>();
    for (const m of clients.data?.items ?? []) if (m.updatedVia) names.add(m.updatedVia);
    return [...names].sort().map((name) => ({ value: name, label: name }));
  }, [clients.data]);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.notes.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.page.trashList.key() }),
    ]);

  const restore = useMutation({
    mutationFn: (id: string) => client.page.restore({ id }),
    onSuccess: () => toast.add({ title: "Memory restored" }),
    onError: (error) => toast.add({ title: "Not restored", description: errorMessage(error), type: "error" }),
    onSettled: refresh,
  });

  const forget = useMutation({
    mutationFn: (memory: Memory) => client.notes.forget({ id: memory.id }),
    onMutate: async (memory) => {
      const key = orpc.notes.memories.queryKey({ input });
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<{ items: Memory[]; total: number }>(key);
      queryClient.setQueryData<{ items: Memory[]; total: number }>(key, (data) =>
        data ? { items: data.items.filter((m) => m.id !== memory.id), total: data.total - 1 } : data,
      );
      return { previous, key };
    },
    onSuccess: (_data, memory) =>
      toast.add({
        title: "Memory deleted",
        actionProps: { children: "Undo", onClick: () => restore.mutate(memory.id) },
      }),
    onError: (error, _memory, context) => {
      if (context?.previous) queryClient.setQueryData(context.key, context.previous);
      toast.add({ title: "Not deleted", description: errorMessage(error), type: "error" });
    },
    onSettled: refresh,
  });

  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const filtering = Boolean(q || via !== ALL);
  const memoryOff = settings ? !settings.aiMemoryEnabled || !settings.workspaceAiMemoryEnabled : false;

  return (
    <>
      <TopBar crumbs={[{ label: NOTES_NAME, link: { to: "/notes" } }, { label: MEMORY_NAME }]} />
      <div className="mx-auto w-full max-w-3xl px-5 pt-12 pb-20 md:px-10 md:pt-16">
        <header>
          <div className="flex items-center justify-between gap-4">
            <h1 className="font-display min-w-0 text-3xl text-fg md:text-4xl">{MEMORY_NAME}</h1>
            <MemorySwitch />
          </div>
          <p className="mt-3 flex items-center gap-3 text-xs text-subtle">
            <PrivateMark label size={13} />
            {list.data && (total > 0 || filtering) ? (
              <span>{total === 1 ? "1 entry" : `${total} entries`}</span>
            ) : null}
          </p>
        </header>

        {list.data && (total > 0 || filtering) ? (
          <div className="mt-8 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="group relative min-w-0 flex-1">
              <MagnifyingGlass
                size={16}
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-subtle"
              />
              <input
                type="search"
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setLimit(PAGE);
                }}
                placeholder="Search memory"
                aria-label="Search memory"
                autoComplete="off"
                className="h-9 w-full rounded-md border border-line bg-raised pr-3 pl-9 text-sm text-fg outline-none transition-[border-color] duration-(--dur-fast) placeholder:text-subtle hover:border-line-strong focus-visible:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-0 [&::-webkit-search-cancel-button]:hidden"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <Select<Sort>
                aria-label="Sort"
                value={sort}
                onValueChange={setSort}
                options={SORTS}
                className="sm:w-36"
              />
              <Select
                aria-label="Written by"
                value={via}
                onValueChange={(v) => {
                  setVia(v);
                  setLimit(PAGE);
                }}
                options={[{ value: ALL, label: "All clients" }, ...clientOptions]}
                className="sm:w-36"
              />
            </div>
          </div>
        ) : null}

        {!list.data ? (
          <p className="mt-10 text-sm text-muted">{list.isError ? "Memory did not load." : "Loading…"}</p>
        ) : items.length ? (
          <>
            <ul
              aria-label={MEMORY_NAME}
              className={`mt-6 divide-y divide-line border-y border-line ${list.isPlaceholderData ? "opacity-70" : ""}`}
            >
              {items.map((m) => (
                <MemoryRow key={m.id} memory={m} sort={sort} onDelete={() => forget.mutate(m)} />
              ))}
            </ul>
            {total > items.length ? (
              <div className="mt-4 flex justify-center">
                <Button variant="ghost" onClick={() => setLimit((n) => Math.min(n + PAGE, 200))}>
                  Show more
                </Button>
              </div>
            ) : null}
          </>
        ) : filtering ? (
          <EmptyState
            className="py-12"
            title="No memory matches"
            art={<MagnifyingGlass size={48} weight="thin" aria-hidden className="text-line-strong" />}
            action={
              <Button
                onClick={() => {
                  setDraft("");
                  setVia(ALL);
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : memoryOff ? (
          <EmptyState
            className="py-12"
            title="AI memory is off"
            art={<Brain size={56} weight="thin" aria-hidden className="text-line-strong" />}
          />
        ) : (
          <EmptyState
            className="py-12"
            title="What your AI remembers lands here"
            art={<Brain size={56} weight="thin" aria-hidden className="text-line-strong" />}
            action={
              <Link to="/settings/integrations" className={buttonClass("secondary")}>
                Connect an AI
              </Link>
            }
          />
        )}
      </div>
    </>
  );
}
