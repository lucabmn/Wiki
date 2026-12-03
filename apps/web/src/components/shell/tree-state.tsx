import { useSuspenseQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, use, useCallback, useMemo } from "react";
import { sessionQuery } from "#/lib/session.ts";
import { useStoredString } from "./shell-prefs.ts";

type TreeState = {
  /** What the user chose for this id, if anything. */
  chosen: (id: string) => boolean | undefined;
  setOpen: (id: string, open: boolean) => void;
};

const TreeStateContext = createContext<TreeState>({ chosen: () => undefined, setOpen: () => {} });

function parse(raw: string | null): Record<string, boolean> {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" ? (value as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

/** Expand/collapse choices for spaces and pages, remembered per user in localStorage. */
export function TreeStateProvider({ children }: { children: ReactNode }) {
  const { data: session } = useSuspenseQuery(sessionQuery);
  const [raw, setRaw] = useStoredString(`octavo:tree:${session?.user.id ?? "anonymous"}`);
  const map = useMemo(() => parse(raw), [raw]);
  const setOpen = useCallback(
    (id: string, open: boolean) => {
      const next = { ...map, [id]: open };
      // Keep the stored map from growing without bound.
      const entries = Object.entries(next).slice(-800);
      setRaw(JSON.stringify(Object.fromEntries(entries)));
    },
    [map, setRaw],
  );
  const value = useMemo(() => ({ chosen: (id: string) => map[id], setOpen }), [map, setOpen]);
  return <TreeStateContext value={value}>{children}</TreeStateContext>;
}

/** Open when the user opened it, otherwise when it is on the path to the current page. */
export function useDisclosure(openByDefault: ReadonlySet<string>) {
  const { chosen, setOpen } = use(TreeStateContext);
  const isOpen = useCallback((id: string) => chosen(id) ?? openByDefault.has(id), [chosen, openByDefault]);
  const toggle = useCallback((id: string) => setOpen(id, !isOpen(id)), [isOpen, setOpen]);
  const open = useCallback((id: string) => setOpen(id, true), [setOpen]);
  return { isOpen, toggle, open };
}
