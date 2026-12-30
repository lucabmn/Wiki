import { cx } from "@octavo/ui/cx";
import { Tooltip } from "@octavo/ui/tooltip";
import type { Icon } from "@phosphor-icons/react";
import { Link, type LinkOptions } from "@tanstack/react-router";
import { createElement } from "react";

/** Sidebar row: regular icon at rest, filled icon plus a marker-yellow tick when active. */
export function NavItem({
  icon,
  label,
  link,
  exact,
  compact,
  count,
}: {
  icon: Icon;
  label: string;
  link: LinkOptions;
  exact?: boolean;
  /** Icon only (collapsed rail); the label moves into a tooltip. */
  compact?: boolean;
  /** A small count at the end of the row (a dot on the rail); hidden when 0. */
  count?: number;
}) {
  const badge = count ? (count > 99 ? "99+" : String(count)) : null;
  const fullLabel = badge ? `${label} (${badge})` : label;
  const item = (
    <Link
      {...link}
      aria-label={compact || badge ? fullLabel : undefined}
      activeOptions={{ exact: exact ?? false }}
      className={cx(
        "group relative flex h-8 items-center gap-2.5 rounded-md text-sm text-muted transition-colors duration-(--dur-fast) hover:bg-hover hover:text-fg data-[status=active]:bg-hover data-[status=active]:text-fg",
        compact ? "w-10 justify-center" : "px-2",
      )}
    >
      {({ isActive }) => (
        <>
          {isActive ? (
            <span aria-hidden className="absolute top-2 bottom-2 -left-2 w-[3px] rounded-r-sm bg-mark" />
          ) : null}
          {createElement(icon, { size: 18, weight: isActive ? "fill" : "regular" })}
          {compact ? null : <span className="flex-1 truncate">{label}</span>}
          {badge && !compact ? (
            <span
              aria-hidden
              className="min-w-5 rounded-pill bg-mark-soft px-1.5 text-center text-xs leading-5 font-medium text-fg tabular-nums"
            >
              {badge}
            </span>
          ) : null}
          {badge && compact ? (
            <span
              aria-hidden
              className="absolute top-1.5 right-2 size-2 rounded-full bg-mark ring-2 ring-base"
            />
          ) : null}
        </>
      )}
    </Link>
  );
  return compact ? (
    <Tooltip content={fullLabel} side="right">
      {item}
    </Tooltip>
  ) : (
    item
  );
}
