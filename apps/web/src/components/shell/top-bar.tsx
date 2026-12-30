import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { IconButton } from "@octavo/ui/icon-button";
import { CaretRight, List, MagnifyingGlass } from "@phosphor-icons/react";
import { Link, type LinkOptions } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";
import { openCommandPalette } from "#/features/command/command-palette.tsx";
import { useShell } from "./shell-context.tsx";

export type Crumb = { label: string; leading?: ReactNode; link?: LinkOptions };

/** Panel header: breadcrumb on the left, the screen's actions on the right. Phones show only the last crumb. */
export function TopBar({
  crumbs,
  actions,
  quietTitle = false,
  rule = false,
}: {
  crumbs: Crumb[];
  actions?: ReactNode;
  /** Hides the last crumb while the screen's own title says the same right below. */
  quietTitle?: boolean;
  /** Always draws the line below, for screens split into columns. */
  rule?: boolean;
}) {
  const { setNavOpen } = useShell();
  return (
    <header
      className={cx(
        "sticky top-0 z-10 flex h-12 items-center gap-3 rounded-t-xl border-b bg-panel/95 px-3 backdrop-blur-sm transition-[border-color] duration-(--dur-fast) md:px-4",
        // An empty bar above the title needs no rule.
        quietTitle && !rule && crumbs.length === 1 && !actions ? "border-transparent" : "border-line",
      )}
    >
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
              {i > 0 ? (
                <CaretRight
                  size={12}
                  className={cx(
                    "hidden shrink-0 text-subtle transition-opacity duration-(--dur-fast) md:block",
                    last && quietTitle && "opacity-0",
                  )}
                />
              ) : null}
              {crumb.link && !last ? (
                <Link {...crumb.link} className="hidden min-w-0 rounded-sm text-muted hover:text-fg md:block">
                  {body}
                </Link>
              ) : (
                <span
                  aria-current={last ? "page" : undefined}
                  className={cx(
                    last ? "min-w-0 text-fg" : "hidden min-w-0 text-muted md:block",
                    last && "transition-opacity duration-(--dur-fast)",
                    last && quietTitle && "opacity-0",
                  )}
                >
                  {body}
                </span>
              )}
            </Fragment>
          );
        })}
      </nav>
      <IconButton label={m.nav_search()} className="md:hidden" onClick={openCommandPalette}>
        <MagnifyingGlass size={18} />
      </IconButton>
      {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
    </header>
  );
}
