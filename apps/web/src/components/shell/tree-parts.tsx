import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { CaretRight } from "@phosphor-icons/react";

export function Caret({ open, onToggle, label }: { open: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      type="button"
      aria-label={open ? m.shell_collapse_named({ name: label }) : m.shell_expand_named({ name: label })}
      aria-expanded={open}
      onClick={onToggle}
      className="inline-flex size-5 shrink-0 items-center justify-center rounded-xs text-subtle hover:bg-active hover:text-fg"
    >
      <CaretRight
        size={11}
        weight="bold"
        className={cx("transition-transform duration-(--dur-fast) ease-out", open && "rotate-90")}
      />
    </button>
  );
}

/** Hover actions sit on top of the row's right edge; touch screens always show them. */
export const rowActionClass =
  "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 data-[popup-open]:opacity-100 [@media(hover:none)]:opacity-100";
