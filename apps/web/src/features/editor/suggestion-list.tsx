import { autoUpdate, computePosition, flip, offset, shift } from "@floating-ui/dom";
import { cx } from "@octavo/ui/cx";
import type { Editor } from "@tiptap/core";
import type { PluginKey } from "@tiptap/pm/state";
import { exitSuggestion, type SuggestionKeyDownProps, type SuggestionProps } from "@tiptap/suggestion";
import { Fragment, type ReactNode, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

export type ListItem = {
  id: string;
  label: string;
  icon: ReactNode;
  detail?: string;
  /** Items of one group follow each other; its name stands above the first. */
  group?: string;
};

type ListState = {
  label: string;
  empty: string;
  items: ListItem[];
  index: number;
  rect: (() => DOMRect | null) | null;
  select: (item: ListItem) => void;
} | null;

let state: ListState = null;
const listeners = new Set<() => void>();
const set = (next: ListState) => {
  state = next;
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

const LISTBOX_ID = "editor-suggestions";
const optionId = (id: string) => `editor-suggestion-${id}`;

function syncAria(editor: Editor) {
  const dom = editor.view.dom;
  const active = state?.items[state.index];
  if (state) {
    dom.setAttribute("aria-controls", LISTBOX_ID);
    dom.setAttribute("aria-expanded", "true");
    if (active) dom.setAttribute("aria-activedescendant", optionId(active.id));
    else dom.removeAttribute("aria-activedescendant");
  } else {
    dom.removeAttribute("aria-controls");
    dom.removeAttribute("aria-activedescendant");
    dom.setAttribute("aria-expanded", "false");
  }
}

/**
 * The `render` option for a Tiptap suggestion: drives the one floating list (`SuggestionList`).
 * Arrows move, Enter or Tab choose, Escape closes.
 */
export function listRenderer<T>(options: {
  pluginKey: PluginKey;
  /** Messages, read each time the list opens or updates. */
  label: () => string;
  empty: () => string;
  toItem: (item: T) => ListItem;
}) {
  return () => {
    let current: SuggestionProps<T> | null = null;
    const update = (props: SuggestionProps<T>) => {
      current = props;
      const byId = new Map(props.items.map((item) => [options.toItem(item).id, item]));
      set({
        label: options.label(),
        empty: options.empty(),
        items: props.items.map(options.toItem),
        index: 0,
        rect: () => props.clientRect?.() ?? null,
        select: (item) => {
          const original = byId.get(item.id);
          if (original !== undefined) props.command(original);
        },
      });
      syncAria(props.editor);
    };
    return {
      onStart: update,
      onUpdate: update,
      onKeyDown: ({ event }: SuggestionKeyDownProps) => {
        if (!state || !current) return false;
        const count = state.items.length;
        if (event.key === "Escape") {
          exitSuggestion(current.editor.view, options.pluginKey);
          return true;
        }
        if (!count) return false;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          const step = event.key === "ArrowDown" ? 1 : -1;
          set({ ...state, index: (state.index + step + count) % count });
          syncAria(current.editor);
          return true;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          const item = state.items[state.index];
          if (item) state.select(item);
          return true;
        }
        return false;
      },
      onExit: (props: SuggestionProps<T>) => {
        set(null);
        syncAria(props.editor);
        current = null;
      },
    };
  };
}

/** The floating list for every suggestion (`/`, `@`, `[[`); render once next to the editor. */
export function SuggestionList() {
  const menu = useSyncExternalStore(
    subscribe,
    () => state,
    () => null,
  );
  const ref = useRef<HTMLDivElement>(null);
  const getRect = menu?.rect;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !getRect) return;
    const reference = { getBoundingClientRect: () => getRect() ?? new DOMRect() };
    return autoUpdate(reference, el, () => {
      void computePosition(reference, el, {
        placement: "bottom-start",
        strategy: "fixed",
        middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })],
      }).then(({ x, y }) => {
        el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      });
    });
  }, [getRect]);

  const activeId = menu?.items[menu.index]?.id;
  useEffect(() => {
    if (activeId) document.getElementById(optionId(activeId))?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  if (!menu) return null;
  return createPortal(
    <div
      ref={ref}
      className="pop-motion fixed top-0 left-0 z-50 w-72 rounded-lg border border-line bg-raised p-1 shadow-pop"
    >
      <div id={LISTBOX_ID} role="listbox" aria-label={menu.label} className="max-h-80 overflow-y-auto">
        {menu.items.length === 0 ? (
          <p className="px-2.5 py-2 text-sm text-muted">{menu.empty}</p>
        ) : (
          menu.items.map((item, i) => (
            <Fragment key={item.id}>
              {item.group && item.group !== menu.items[i - 1]?.group ? (
                <p role="presentation" className="px-2 pt-2 pb-1 text-xs text-subtle first:pt-1">
                  {item.group}
                </p>
              ) : null}
              <div
                id={optionId(item.id)}
                role="option"
                aria-selected={i === menu.index}
                tabIndex={-1}
                // Keep focus (and the selection) in the editor while clicking.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => menu.select(item)}
                onMouseMove={() => i !== menu.index && set({ ...menu, index: i })}
                className={cx(
                  "flex h-9 cursor-default items-center gap-2.5 rounded-md px-2 text-sm",
                  i === menu.index ? "bg-hover" : undefined,
                )}
              >
                <span className="flex w-5 shrink-0 justify-center text-muted">{item.icon}</span>
                <span className="min-w-0 flex-1 truncate text-fg">{item.label}</span>
                {item.detail ? (
                  <span className="max-w-[40%] shrink-0 truncate text-xs text-subtle">{item.detail}</span>
                ) : null}
              </div>
            </Fragment>
          ))
        )}
      </div>
    </div>,
    document.body,
  );
}
