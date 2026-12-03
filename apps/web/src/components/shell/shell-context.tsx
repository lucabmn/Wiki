import { createContext, type ReactNode, use, useCallback, useMemo, useState } from "react";
import { storeSidebarCollapsed } from "./shell-prefs.ts";

type ShellState = {
  /** Mobile navigation drawer. */
  navOpen: boolean;
  setNavOpen: (open: boolean) => void;
  /** Desktop sidebar reduced to an icon rail. */
  collapsed: boolean;
  toggleCollapsed: () => void;
};

const ShellContext = createContext<ShellState>({
  navOpen: false,
  setNavOpen: () => {},
  collapsed: false,
  toggleCollapsed: () => {},
});

export function ShellProvider({
  initialCollapsed,
  children,
}: {
  initialCollapsed: boolean;
  children: ReactNode;
}) {
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      storeSidebarCollapsed(!prev);
      return !prev;
    });
  }, []);
  const value = useMemo(
    () => ({ navOpen, setNavOpen, collapsed, toggleCollapsed }),
    [navOpen, collapsed, toggleCollapsed],
  );
  return <ShellContext value={value}>{children}</ShellContext>;
}

export const useShell = () => use(ShellContext);
