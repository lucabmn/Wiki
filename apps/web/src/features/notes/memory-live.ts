import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { orpc } from "#/lib/orpc.ts";
import { memoryVersionQuery } from "./memory-params.ts";

/** How often the version is checked while the screen is visible. */
const POLL_MS = 5_000;
/** Changes within this time after the person's own action are theirs: no refetch from here, no highlight. */
const OWN_CHANGE_MS = 4_000;
/** How long a new entry stays tinted. */
const HIGHLIGHT_MS = 2_500;
/** How long after a change from elsewhere new entries count as arrived (the lists refetch meanwhile). */
const LIVE_WINDOW_MS = 4_000;

/** New entries above the first one in view should not push it down (browsers without scroll anchoring). */
function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let node = el?.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight)
      return node;
  }
  return document.scrollingElement as HTMLElement | null;
}

/** The first entry in view and its place within the list (not the window, so scrolling meanwhile is fine). */
function firstInView(root: HTMLElement): { id: string; offset: number } | null {
  const rootTop = root.getBoundingClientRect().top;
  for (const el of root.querySelectorAll<HTMLElement>("[data-memory-id]")) {
    const top = el.getBoundingClientRect().top;
    if (top >= 48) return { id: el.dataset.memoryId ?? "", offset: top - rootTop };
  }
  return null;
}

const nativeAnchoring = () => typeof CSS !== "undefined" && CSS.supports("overflow-anchor", "auto");

/**
 * Live updates of the memory screen: polls the cheap version fingerprint every five seconds while the tab is
 * visible, refetches the lists once when it changes, and reports which entries arrived meanwhile (for a
 * brief highlight and the "2 new" pill). The person's own changes refetch through their mutations instead.
 */
export function useMemoryLive({
  items,
  listRef,
  sentinelRef,
}: {
  /** Every entry on screen (pinned group and list). */
  items: ReadonlyArray<{ id: string }>;
  listRef: RefObject<HTMLElement | null>;
  /** An element at the top of the screen; while it is out of view, new entries are counted in the pill. */
  sentinelRef: RefObject<HTMLElement | null>;
}) {
  const queryClient = useQueryClient();
  const version = useQuery({
    ...memoryVersionQuery,
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const baseline = useRef<string | null>(null);
  const ownChangeAt = useRef(0);
  // Until when a list change counts as the live refetch (several queries refetch; the list may come last).
  const liveUntil = useRef(0);
  const known = useRef<Set<string> | null>(null);
  const anchor = useRef<{ id: string; offset: number } | null>(null);
  const atTop = useRef(true);
  const [arrived, setArrived] = useState<ReadonlySet<string>>(() => new Set());
  const [newCount, setNewCount] = useState(0);

  const markOwnChange = useCallback(() => {
    ownChangeAt.current = Date.now();
    liveUntil.current = 0;
  }, []);

  const next = version.data?.version;
  useEffect(() => {
    if (!next) return;
    if (baseline.current === null || baseline.current === next) {
      baseline.current = next;
      return;
    }
    baseline.current = next;
    const own = queryClient.isMutating() > 0 || Date.now() - ownChangeAt.current < OWN_CHANGE_MS;
    if (own) return;
    liveUntil.current = Date.now() + LIVE_WINDOW_MS;
    const root = listRef.current;
    anchor.current = root && !nativeAnchoring() ? firstInView(root) : null;
    void queryClient.invalidateQueries({ queryKey: orpc.notes.memories.key() });
    void queryClient.resetQueries({ queryKey: orpc.notes.memoryIndex.key() });
  }, [next, queryClient, listRef]);

  // Ids that were not on screen before a live refetch arrived while watching.
  useLayoutEffect(() => {
    const ids = items.map((m) => m.id);
    if (!known.current) {
      known.current = new Set(ids);
      return;
    }
    const fresh = ids.filter((id) => !known.current?.has(id));
    for (const id of fresh) known.current.add(id);
    if (Date.now() > liveUntil.current) return;
    if (!fresh.length) return;
    liveUntil.current = 0;
    // Keep the first entry in view where it was; browsers with scroll anchoring do this themselves.
    const before = anchor.current;
    anchor.current = null;
    const root = listRef.current;
    if (before && root && !atTop.current) {
      const el = root.querySelector<HTMLElement>(`[data-memory-id="${CSS.escape(before.id)}"]`);
      const delta = el
        ? el.getBoundingClientRect().top - root.getBoundingClientRect().top - before.offset
        : 0;
      const scroller = scrollParent(root);
      if (scroller && Math.abs(delta) > 1) scroller.scrollTop += delta;
    }
    setArrived((prev) => new Set([...prev, ...fresh]));
    if (!atTop.current) setNewCount((n) => n + fresh.length);
    window.setTimeout(() => {
      setArrived((prev) => {
        const rest = new Set(prev);
        for (const id of fresh) rest.delete(id);
        return rest;
      });
    }, HIGHLIGHT_MS);
  }, [items, listRef]);

  // Whether the top of the screen is in view: new entries there need no pill.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        atTop.current = Boolean(entry?.isIntersecting);
        if (atTop.current) setNewCount(0);
      },
      { rootMargin: "-48px 0px 0px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [sentinelRef]);

  const scrollToTop = useCallback(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    sentinelRef.current?.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
    setNewCount(0);
  }, [sentinelRef]);

  return { arrived, newCount, scrollToTop, markOwnChange };
}
