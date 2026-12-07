import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import { CaretDown } from "@phosphor-icons/react";
import {
  type ComponentProps,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
} from "react";
import { numberFormat } from "#/lib/format.ts";

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** "45%" / "45 %": a fraction between 0 and 1 as a whole percentage, in the reader's language. */
export const formatPercent = (fraction: number) =>
  numberFormat({ style: "percent", maximumFractionDigits: 0 }).format(fraction);

/** "Mod-Shift-x" → "Ctrl+Shift+X" (or "⌘⇧X" on a Mac); key names are messages ("Strg" on a German keyboard). */
export function formatShortcut(keys: string): string {
  const mac = isMac();
  const parts = keys.split("-").map((part) => {
    if (part === "Mod") return mac ? "⌘" : m.editor_key_ctrl();
    if (part === "Shift") return mac ? "⇧" : m.editor_key_shift();
    if (part === "Alt") return mac ? "⌥" : m.editor_key_alt();
    if (part === "ArrowUp") return "↑";
    if (part === "ArrowDown") return "↓";
    if (part === "Tab") return m.editor_key_tab();
    return part.length === 1 ? part.toUpperCase() : part;
  });
  return parts.join(mac ? "" : "+");
}

/** Tooltip with an optional shortcut, for icon buttons in the editor's toolbars. */
export function Hint({
  label,
  shortcut,
  children,
  side = "bottom",
}: {
  label: string;
  shortcut?: string;
  children: ReactElement;
  side?: "top" | "bottom" | "left" | "right";
}) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={6} className="z-[60]">
          <BaseTooltip.Popup className="pop-motion flex items-center gap-2 rounded-sm bg-ink px-2 py-1 text-xs font-medium text-on-ink">
            {label}
            {shortcut ? <span className="opacity-60">{formatShortcut(shortcut)}</span> : null}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}

export type ToolButtonProps = Omit<ComponentProps<"button">, "children"> & {
  label: string;
  shortcut?: string;
  active?: boolean;
  /** Visible text next to (or instead of) the icon. */
  text?: ReactNode;
  icon?: ReactNode;
  /** A small caret after the content: the button opens a menu or popover. */
  caret?: boolean;
  tooltipSide?: "top" | "bottom" | "left" | "right";
};

/**
 * A toolbar button that never takes the selection away from the text (mousedown is cancelled),
 * shows its pressed state and has a tooltip with the shortcut.
 */
export function ToolButton({
  label,
  shortcut,
  active,
  text,
  icon,
  caret,
  className,
  tooltipSide,
  ...props
}: ToolButtonProps) {
  const button = (
    <button
      type="button"
      aria-label={text ? undefined : label}
      aria-pressed={active ?? undefined}
      data-tool=""
      onMouseDown={(e) => e.preventDefault()}
      className={cx(
        "tool-button",
        text || caret ? "gap-1 px-1.5" : "w-(--tool-size)",
        active && "is-active",
        className,
      )}
      {...props}
    >
      {icon}
      {text}
      {caret ? <CaretDown size={10} className="tool-caret" aria-hidden /> : null}
    </button>
  );
  return (
    <Hint label={label} shortcut={shortcut} side={tooltipSide}>
      {button}
    </Hint>
  );
}

export const ToolDivider = () => <span className="tool-divider" aria-hidden />;

/**
 * Roving focus for a `role="toolbar"`: one Tab stop, arrow keys (and Home/End) move between its
 * buttons. Call once per toolbar; items are the elements marked `data-tool`.
 */
export function useRovingFocus(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const items = () =>
      Array.from(root.querySelectorAll<HTMLElement>("[data-tool]")).filter(
        (el) => !el.hasAttribute("disabled") && el.offsetParent !== null,
      );
    const sync = (current?: HTMLElement) => {
      const all = items();
      const active =
        current && all.includes(current) ? current : (all.find((el) => el.tabIndex === 0) ?? all[0]);
      for (const el of all) el.tabIndex = el === active ? 0 : -1;
    };
    sync();
    const onFocus = (event: FocusEvent) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>("[data-tool]");
      if (target) sync(target);
    };
    const observer = new MutationObserver(() => sync());
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["disabled"],
    });
    root.addEventListener("focusin", onFocus);
    return () => {
      observer.disconnect();
      root.removeEventListener("focusin", onFocus);
    };
  }, [ref]);

  return (event: KeyboardEvent<HTMLElement>) => {
    const root = ref.current;
    if (!root) return;
    const all = Array.from(root.querySelectorAll<HTMLElement>("[data-tool]")).filter(
      (el) => !el.hasAttribute("disabled") && el.offsetParent !== null,
    );
    const index = all.indexOf(document.activeElement as HTMLElement);
    if (index < 0) return;
    const next =
      event.key === "ArrowRight"
        ? all[(index + 1) % all.length]
        : event.key === "ArrowLeft"
          ? all[(index - 1 + all.length) % all.length]
          : event.key === "Home"
            ? all[0]
            : event.key === "End"
              ? all.at(-1)
              : null;
    if (!next) return;
    event.preventDefault();
    next.focus();
    next.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
}
