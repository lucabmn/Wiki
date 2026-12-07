import type {
  Memory,
  MemoryKind,
  MemoryKindFilter,
  MemoryPage,
  MemoryPages,
  MemoryParams,
  MemorySort,
  MemoryTagCount,
} from "./memory-params.ts";

/* Optimistic edits of the cached memory list; pure, so they are easy to test. */

const NO_FILTERS: MemoryParams = {};

/** Tag counts after an entry's tags change from `before` to `after` (tags at 0 drop out, unless filtered by). */
function countTags(
  counts: MemoryTagCount[],
  before: string[],
  after: string[],
  params: MemoryParams,
): MemoryTagCount[] {
  if (!before.length && !after.length) return counts;
  const next = new Map(counts.map((c) => [c.tag, c.count]));
  for (const tag of before) next.set(tag, (next.get(tag) ?? 0) - 1);
  for (const tag of after) next.set(tag, (next.get(tag) ?? 0) + 1);
  return [...next]
    .filter(([tag, count]) => count > 0 || tag === params.tag)
    .map(([tag, count]) => ({ tag, count: Math.max(0, count) }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** One entry changes kind: the loaded pages and their per-kind counts move together. */
export function withKind(
  data: MemoryPages | undefined,
  id: string,
  kind: MemoryKind | null,
  filter: MemoryKindFilter | undefined,
): MemoryPages | undefined {
  const current = data?.pages.flatMap((p) => p.items).find((m) => m.id === id);
  if (!data || !current || current.kind === kind) return data;
  const from: MemoryKindFilter = current.kind ?? "untyped";
  const to: MemoryKindFilter = kind ?? "untyped";
  const leaves = filter !== undefined && filter !== to;
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      items: leaves
        ? page.items.filter((m) => m.id !== id)
        : page.items.map((m) => (m.id === id ? { ...m, kind } : m)),
      total: leaves ? page.total - 1 : page.total,
      kinds: { ...page.kinds, [from]: Math.max(0, page.kinds[from] - 1), [to]: page.kinds[to] + 1 },
    })),
  };
}

/** One entry leaves the list (deleted): items, total, its kind's count and its tags' counts. */
export function withoutMemory(data: MemoryPages | undefined, id: string): MemoryPages | undefined {
  const current = data?.pages.flatMap((p) => p.items).find((m) => m.id === id);
  if (!data || !current) return data;
  const kind: MemoryKindFilter = current.kind ?? "untyped";
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      items: page.items.filter((m) => m.id !== id),
      total: Math.max(0, page.total - 1),
      kinds: { ...page.kinds, [kind]: Math.max(0, page.kinds[kind] - 1) },
      tags: countTags(page.tags, current.tags, [], NO_FILTERS),
    })),
  };
}

/** The person's flags on an entry, as `notes.updateMemory` changes them. */
export type MemoryPatch = Partial<Pick<Memory, "pinned" | "hiddenFromAi" | "tags" | "expiresAt">>;

/** Whether an entry matches the pinned / hidden filter. */
const matchesShow = (m: Memory, params: MemoryParams) =>
  params.show === "pinned" ? m.pinned : params.show === "hidden" ? m.hiddenFromAi : true;

/** One page of the list after the patch. `extra`: a further filter of this list (the pinned group). */
function patchPage(
  page: MemoryPage,
  current: Memory,
  next: Memory,
  params: MemoryParams,
  extra?: (m: Memory) => boolean,
): MemoryPage {
  const shows = matchesShow(next, params) && (extra?.(next) ?? true);
  const tagged = params.tag === undefined || next.tags.includes(params.tag);
  const leaves = !shows || !tagged;
  const kind: MemoryKindFilter = current.kind ?? "untyped";
  return {
    ...page,
    items: leaves
      ? page.items.filter((m) => m.id !== current.id)
      : page.items.map((m) => (m.id === current.id ? next : m)),
    // Every loaded page carries the same counts.
    total: leaves ? Math.max(0, page.total - 1) : page.total,
    // Kinds are counted under the tag and flag filters, tags under the kind and flag filters.
    kinds: shows && tagged ? page.kinds : { ...page.kinds, [kind]: Math.max(0, page.kinds[kind] - 1) },
    tags: countTags(page.tags, current.tags, shows ? next.tags : [], params),
  };
}

/**
 * Pin, hide or tag one entry in the cached list under `params`. An entry that no longer matches the filters
 * (unpinned under "Pinned", tag removed while filtering by it) leaves the list; counts follow.
 */
export function withPatch(
  data: MemoryPages | undefined,
  id: string,
  patch: MemoryPatch,
  params: MemoryParams,
): MemoryPages | undefined {
  const current = data?.pages.flatMap((p) => p.items).find((m) => m.id === id);
  if (!data || !current) return data;
  const next: Memory = { ...current, ...patch };
  return { ...data, pages: data.pages.map((page) => patchPage(page, current, next, params)) };
}

const dateOf = (m: Memory, sort: MemorySort) =>
  new Date(sort === "updated" ? m.updatedAt : m.createdAt).getTime();

/** Index at which `entry` belongs in a list sorted by `sort`. */
function sortedIndex(items: Memory[], entry: Memory, sort: MemorySort): number {
  const after = (m: Memory) =>
    sort === "title"
      ? m.title.toLowerCase().localeCompare(entry.title.toLowerCase()) > 0
      : dateOf(m, sort) < dateOf(entry, sort);
  const at = items.findIndex(after);
  return at === -1 ? items.length : at;
}

/**
 * The pinned group (a single page of pinned entries under `params`) after a patch: pinning adds the entry
 * in sort order, unpinning removes it, other changes apply in place.
 */
export function withPinnedPatch(
  data: MemoryPage | undefined,
  memory: Memory,
  patch: MemoryPatch,
  params: MemoryParams,
): MemoryPage | undefined {
  if (!data) return data;
  const next: Memory = { ...memory, ...patch };
  const listed = data.items.some((m) => m.id === memory.id);
  if (listed) return patchPage(data, memory, next, params, (m) => m.pinned);
  if (!next.pinned || !matchesShow(next, params)) return data;
  if (params.tag !== undefined && !next.tags.includes(params.tag)) return data;
  const at = sortedIndex(data.items, next, params.sort ?? "created");
  return {
    ...data,
    items: [...data.items.slice(0, at), next, ...data.items.slice(at)],
    total: data.total + 1,
  };
}
