import { m } from "@octavo/i18n/messages";
import { IconButton } from "@octavo/ui/icon-button";
import { CaretRight, List } from "@phosphor-icons/react";
import { Link, type LinkOptions } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";
import { useShell } from "./shell-context.tsx";

export type Crumb = { label: string; leading?: ReactNode; link?: LinkOptions };

/** Panel header: breadcrumb on the left, the screen's actions on the right. Phones show only the last crumb. */
export function TopBar({ crumbs, actions }: { crumbs: Crumb[]; actions?: ReactNode }) {
  const { setNavOpen } = useShell();
  return (
    <header className="sticky top-0 z-10 flex h-12 items-center gap-3 rounded-t-xl border-b border-line bg-panel/95 px-3 backdrop-blur-sm md:px-4">
      <IconButton label={m.shell_navigation_open()} className="md:hidden" onClick={() => setNavOpen(true)}>
        <List size={18} />
      </IconButton>
      <nav
        aria-label={m.shell_breadcrumb_aria()}
        className="flex min-w-0 flex-1 items-center gap-1.5 text-sm"
      >
        {crumbs.map((crumb, i) => {
          const last = i === crumbs.length - 1;
          const body = (
            <span className="flex min-w-0 items-center gap-2">
              {crumb.leading}
              <span className="truncate">{crumb.label}</span>
            </span>
          );
          return (
            <Fragment key={`${i}-${crumb.label}`}>
              {i > 0 ? <CaretRight size={12} className="hidden shrink-0 text-subtle md:block" /> : null}
              {crumb.link && !last ? (
                <Link {...crumb.link} className="hidden min-w-0 rounded-sm text-muted hover:text-fg md:block">
                  {body}
                </Link>
              ) : (
                <span
                  aria-current={last ? "page" : undefined}
                  className={last ? "min-w-0 text-fg" : "hidden min-w-0 text-muted md:block"}
                >
                  {body}
                </span>
              )}
            </Fragment>
          );
        })}
      </nav>
      {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
    </header>
  );
}
