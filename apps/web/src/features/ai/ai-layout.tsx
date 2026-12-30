import { m } from "@octavo/i18n/messages";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { overviewQuery } from "./queries.ts";

/** Frame of the company AI area: title and section tabs; every section is its own route. */
export function AiLayout() {
  const { data: overview } = useSuspenseQuery(overviewQuery);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const tabsRef = useRef<HTMLElement>(null);
  // On a phone the open section's tab may lie outside the visible part of the row.
  useEffect(() => {
    const nav = tabsRef.current;
    const active = nav?.querySelector<HTMLElement>(`a[href="${pathname}"]`);
    if (nav && active) nav.scrollLeft = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
  }, [pathname]);
  const tabs = [
    { to: "/ai", label: m.ai_tab_connect(), exact: true, count: 0 },
    { to: "/ai/profile", label: m.ai_tab_profile(), count: 0 },
    { to: "/ai/skills", label: m.ai_tab_skills(), count: 0 },
    {
      to: "/ai/knowledge",
      label: m.ai_tab_knowledge(),
      count: overview.canManage ? overview.reviews.attention : overview.reviews.mine,
    },
    ...(overview.canManage
      ? [{ to: "/ai/gaps", label: m.ai_tab_gaps(), count: overview.openGaps ?? 0 } as const]
      : []),
  ] as const;
  return (
    <>
      <TopBar crumbs={[{ label: m.nav_ai() }]} />
      <div className="mx-auto w-full max-w-3xl px-5 pt-10 pb-24 md:px-10 md:pt-14">
        <h1 className="font-display text-3xl text-fg">{m.nav_ai()}</h1>
        <nav
          ref={tabsRef}
          aria-label={m.ai_tabs_aria()}
          className="relative mt-6 flex gap-5 overflow-x-auto border-b border-line [scrollbar-width:none]"
        >
          {tabs.map((tab) => (
            <Link
              key={tab.to}
              to={tab.to}
              activeOptions={{ exact: "exact" in tab }}
              aria-label={tab.count ? m.ai_tab_count_aria({ label: tab.label, count: tab.count }) : undefined}
              className="relative flex h-10 shrink-0 items-center gap-1.5 text-sm font-medium whitespace-nowrap text-muted transition-colors duration-(--dur-fast) after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 hover:text-fg data-[status=active]:text-fg data-[status=active]:after:bg-mark"
            >
              {tab.label}
              {tab.count ? (
                <span
                  aria-hidden
                  className="min-w-5 rounded-pill bg-mark-soft px-1.5 text-center text-xs leading-5 text-fg tabular-nums"
                >
                  {tab.count > 99 ? "99+" : tab.count}
                </span>
              ) : null}
            </Link>
          ))}
        </nav>
        <div className="pt-8">
          <Outlet />
        </div>
      </div>
    </>
  );
}
