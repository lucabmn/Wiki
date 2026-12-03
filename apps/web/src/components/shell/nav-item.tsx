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
}: {
  icon: Icon;
  label: string;
  link: LinkOptions;
  exact?: boolean;
  /** Icon only (collapsed rail); the label moves into a tooltip. */
  compact?: boolean;
}) {
  const item = (
    <Link
      {...link}
      aria-label={compact ? label : undefined}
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
          {compact ? null : <span className="truncate">{label}</span>}
        </>
      )}
    </Link>
  );
  return compact ? (
    <Tooltip content={label} side="right">
      {item}
    </Tooltip>
  ) : (
    item
  );
}
