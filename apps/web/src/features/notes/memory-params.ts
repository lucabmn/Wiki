import type { AppOutputs } from "@octavo/api";
import { MEMORY_KINDS, type MemoryKind } from "@octavo/core/memory-kinds";
import type { InfiniteData } from "@tanstack/react-query";
import { z } from "zod";
import { dateTimeFormat } from "#/lib/format.ts";
import { orpc } from "#/lib/orpc.ts";

export type { MemoryKind };
export type MemoryKindFilter = MemoryKind | "untyped";
export type MemorySort = "created" | "updated" | "title";
export type MemoryPage = AppOutputs["notes"]["memories"];
export type Memory = MemoryPage["items"][number];
export type MemoryPages = InfiniteData<MemoryPage, number>;
export type MemoryTagCount = MemoryPage["tags"][number];
/** Narrow the list to pinned entries, or to entries hidden from AI. */
export type MemoryShow = "pinned" | "hidden";

export const KIND_FILTERS = [...MEMORY_KINDS, "untyped"] as const;

/**
 * `/memory?q=&sort=&via=&kind=&tag=&show=&since=`; the timeline (newest first) is the default and stays out
 * of the URL. `since` is a day (`2026-12-06`, UTC), as Inbox notices link it.
 */
export const memorySearchSchema = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  sort: z.enum(["updated", "title"]).optional().catch(undefined),
  via: z.string().trim().max(100).optional().catch(undefined),
  kind: z.enum(KIND_FILTERS).optional().catch(undefined),
  tag: z.string().trim().min(1).max(100).optional().catch(undefined),
  show: z.enum(["pinned", "hidden"]).optional().catch(undefined),
  since: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .catch(undefined),
});

export type MemoryParams = z.infer<typeof memorySearchSchema>;

export const MEMORY_PAGE_SIZE = 50;

/** The list filters as the API takes them (sort and paging aside). */
export function memoryFilters(params: MemoryParams) {
  return {
    ...(params.q ? { q: params.q } : {}),
    ...(params.via ? { via: params.via } : {}),
    ...(params.kind ? { kind: params.kind } : {}),
    ...(params.tag ? { tag: params.tag } : {}),
    ...(params.show === "pinned" ? { pinned: true } : {}),
    ...(params.show === "hidden" ? { hidden: true } : {}),
    ...(params.since ? { since: params.since } : {}),
  };
}

/** Any filter that narrows the list (sort does not). */
export const isFiltered = (params: MemoryParams) =>
  Boolean(params.q || params.via || params.kind || params.tag || params.show || params.since);

export function memoriesQuery(params: MemoryParams) {
  const filters = { sort: params.sort ?? ("created" as const), ...memoryFilters(params) };
  return orpc.notes.memories.infiniteOptions({
    input: (offset: number) => ({ ...filters, limit: MEMORY_PAGE_SIZE, offset }),
    initialPageParam: 0,
    getNextPageParam: (last: MemoryPage, all: MemoryPage[]) => {
      const loaded = all.reduce((n, page) => n + page.items.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
  });
}

/** Pinned entries under the same filters, for the group on top of the timeline. */
export const PINNED_LIMIT = 50;
export const pinnedMemoriesQuery = (params: MemoryParams) =>
  orpc.notes.memories.queryOptions({
    input: {
      sort: params.sort ?? "created",
      ...memoryFilters(params),
      pinned: true,
      limit: PINNED_LIMIT,
    },
  });

/** Every client that wrote a memory and every tag in use, for filters and tag suggestions (one request). */
export const memoryClientsQuery = orpc.notes.memories.queryOptions({
  input: { limit: 200 },
  staleTime: 60_000,
});

export const memoryIndexQuery = orpc.notes.memoryIndex.queryOptions();

/** A handoff counts as the last conversation for this many days (`HANDOFF_RECENT_DAYS` in core). */
const HANDOFF_RECENT_DAYS = 14;

/** The latest handoff of the last two weeks; `since` is a day, so the key stays the same all day. */
export const lastHandoffQuery = (today: string) => {
  const since = new Date(`${today}T00:00:00Z`);
  since.setUTCDate(since.getUTCDate() - HANDOFF_RECENT_DAYS);
  return orpc.notes.memories.queryOptions({
    input: { kind: "handoff", sort: "updated", since: since.toISOString().slice(0, 10), limit: 1 },
  });
};

export const memoryVersionQuery = orpc.notes.memoryVersion.queryOptions();

/** "Dec 6" for a `since` day (UTC, like the notices that link it). */
export const sinceLabel = (day: string) =>
  dateTimeFormat({ month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
