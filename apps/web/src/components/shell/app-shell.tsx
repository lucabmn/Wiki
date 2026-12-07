import { m } from "@octavo/i18n/messages";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Outlet, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { CommandPalette } from "#/features/command/command-palette.tsx";
import { useNewNoteShortcut } from "#/features/notes/notes-actions.ts";
import { sessionQuery } from "#/lib/session.ts";
import { NetworkStatus } from "./network-status.tsx";
import { ShellProvider, useShell } from "./shell-context.tsx";
import { useReadingWidth } from "./shell-prefs.ts";
import { Sidebar } from "./sidebar.tsx";

/** Under 768px the sidebar lives in a modal <dialog>: focus is trapped, Esc and the backdrop close it. */
function MobileDrawer() {
  const { navOpen, setNavOpen } = useShell();
  const ref = useRef<HTMLDialogElement>(null);
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => setNavOpen(false), [pathname, setNavOpen]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (navOpen && !dialog.open) dialog.showModal();
    if (!navOpen && dialog.open) dialog.close();
  }, [navOpen]);

  useEffect(() => {
    // The drawer is meaningless on wide screens; close it if the window grows past the breakpoint.
    const query = window.matchMedia("(min-width: 768px)");
    const onChange = () => query.matches && setNavOpen(false);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [setNavOpen]);

  return (
    <dialog
      ref={ref}
      aria-label={m.shell_navigation_aria()}
      onClose={() => setNavOpen(false)}
      onClick={(event) => {
        // Clicks on the ::backdrop land on the dialog element itself.
        if (event.target === event.currentTarget) setNavOpen(false);
      }}
      className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-[min(300px,86vw)] max-w-none -translate-x-full border-r border-line bg-base p-0 text-fg transition-[translate,display,overlay] transition-discrete duration-(--dur) ease-(--ease-out) backdrop:bg-overlay backdrop:opacity-0 backdrop:transition-[opacity,display,overlay] backdrop:transition-discrete backdrop:duration-(--dur) open:translate-x-0 open:backdrop:opacity-100 md:hidden starting:open:-translate-x-full starting:open:backdrop:opacity-0"
    >
      <Sidebar variant="drawer" className="h-dvh w-full" />
    </dialog>
  );
}

function ReadingWidthAttribute() {
  const { data: session } = useSuspenseQuery(sessionQuery);
  const [width] = useReadingWidth(session?.user.id ?? "anonymous");
  useEffect(() => {
    document.documentElement.dataset.reading = width;
  }, [width]);
  return null;
}

function ShellLayout() {
  const { collapsed, toggleCollapsed } = useShell();
  useNewNoteShortcut();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "\\") {
        event.preventDefault();
        toggleCollapsed();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleCollapsed]);

  return (
    <div className="flex min-h-dvh bg-base">
      <Sidebar variant={collapsed ? "rail" : "full"} className="sticky top-0 hidden h-dvh md:flex" />
      <MobileDrawer />
      <main id="content" className="min-w-0 flex-1 p-2 md:pl-0">
        <div
          className="flex min-h-[calc(100dvh-1rem)] flex-col rounded-xl border border-line bg-panel"
          style={{ viewTransitionName: "content" }}
        >
          <Outlet />
        </div>
      </main>
      <CommandPalette />
      <NetworkStatus />
      <ReadingWidthAttribute />
    </div>
  );
}

/** Inset window: the sidebar sits on the frame, content lives in one panel 8px from the edges. */
export function AppShell({ initialCollapsed }: { initialCollapsed: boolean }) {
  return (
    <ShellProvider initialCollapsed={initialCollapsed}>
      <ShellLayout />
    </ShellProvider>
  );
}
