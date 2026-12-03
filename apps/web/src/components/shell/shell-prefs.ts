import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { useCallback, useSyncExternalStore } from "react";

export const SIDEBAR_COOKIE = "octavo-sidebar";

/** Collapsed sidebar lives in a cookie so the server renders the right width on first paint. */
export const getSidebarCollapsed = createIsomorphicFn()
  .server((): boolean => getCookie(SIDEBAR_COOKIE) === "collapsed")
  .client((): boolean => document.cookie.split("; ").includes(`${SIDEBAR_COOKIE}=collapsed`));

export function storeSidebarCollapsed(collapsed: boolean) {
  document.cookie = `${SIDEBAR_COOKIE}=${collapsed ? "collapsed" : "open"}; path=/; max-age=31536000; samesite=lax`;
}

// Per-browser preferences in localStorage, readable from any component and synced across tabs.
const listeners = new Set<() => void>();

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Private mode or blocked storage: the preference simply is not remembered.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = () => listener();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** A string stored under `key`; `null` on the server and when nothing is stored. */
export function useStoredString(key: string): [string | null, (value: string | null) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => readStorage(key),
    () => null,
  );
  const set = useCallback((next: string | null) => writeStorage(key, next), [key]);
  return [value, set];
}

export const READING_WIDTHS = ["normal", "wide"] as const;
export type ReadingWidth = (typeof READING_WIDTHS)[number];
export const readingWidthKey = (userId: string) => `octavo:reading-width:${userId}`;

export function useReadingWidth(userId: string): [ReadingWidth, (value: ReadingWidth) => void] {
  const [raw, set] = useStoredString(readingWidthKey(userId));
  const value: ReadingWidth = raw === "wide" ? "wide" : "normal";
  return [value, (next) => set(next === "normal" ? null : next)];
}
