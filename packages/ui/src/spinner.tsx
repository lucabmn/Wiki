import { m } from "@octavo/i18n/messages";
import { cx } from "./cx.ts";

export function Spinner({
  size = 16,
  className,
  label = m.ui_loading(),
}: {
  size?: number;
  className?: string;
  label?: string;
}) {
  return (
    <svg
      role="status"
      aria-label={label}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={cx("animate-spin text-muted", className)}
    >
      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.5" />
      <path d="M14.5 8A6.5 6.5 0 0 0 8 1.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
