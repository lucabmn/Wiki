import { createElement } from "react";
import { cx } from "./cx.ts";
import { spaceIcon } from "./space-icons.tsx";

export type SpaceColor = "rose" | "coral" | "amber" | "moss" | "teal" | "sky" | "iris" | "plum";

export type SpaceTileProps = { color: SpaceColor; icon: string; size?: number; className?: string };

/** The space identity: its colour at ~18% behind its icon in full colour. */
export function SpaceTile({ color, icon, size = 20, className }: SpaceTileProps) {
  return (
    <span
      aria-hidden
      className={cx("inline-flex shrink-0 items-center justify-center", className)}
      style={{
        width: size,
        height: size,
        borderRadius: Math.max(4, Math.round(size * 0.28)),
        color: `var(--space-${color})`,
        background: `color-mix(in oklab, var(--space-${color}) 18%, transparent)`,
      }}
    >
      {createElement(spaceIcon(icon), { size: Math.round(size * 0.62), weight: "fill" })}
    </span>
  );
}
