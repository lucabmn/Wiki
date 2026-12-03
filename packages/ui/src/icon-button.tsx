import type { ComponentProps } from "react";
import { cx } from "./cx.ts";

export type IconButtonProps = ComponentProps<"button"> & {
  /** Accessible name; icon-only buttons must have one. */
  label: string;
  size?: "sm" | "md";
  active?: boolean;
};

export function IconButton({
  label,
  size = "md",
  active,
  className,
  type = "button",
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-md text-muted",
        "transition-colors duration-(--dur-fast) ease-out hover:bg-hover hover:text-fg",
        "disabled:pointer-events-none disabled:opacity-45",
        size === "sm" ? "size-7" : "size-8",
        active && "bg-active text-fg",
        className,
      )}
      {...props}
    />
  );
}
