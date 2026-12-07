import { m } from "@octavo/i18n/messages";
import { MagnifyingGlass } from "@phosphor-icons/react";
import { type KeyboardEvent, useRef, useState } from "react";
import { findEmoji } from "./emoji.ts";

const COLUMNS = 8;

/** Search field over an emoji grid; Enter in the field picks the first match, arrows move in the grid. */
export function EmojiGrid({
  onPick,
  onCancel,
  selected,
}: {
  onPick: (emoji: string) => void;
  onCancel?: () => void;
  selected?: string | null;
}) {
  const [query, setQuery] = useState("");
  const grid = useRef<HTMLDivElement>(null);
  const matches = findEmoji(query);

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const steps: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: COLUMNS,
      ArrowUp: -COLUMNS,
    };
    const step = steps[event.key];
    if (step === undefined) return;
    const buttons = Array.from(grid.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    event.preventDefault();
    if (index + step < 0 && step === -COLUMNS) {
      grid.current?.parentElement?.querySelector("input")?.focus();
      return;
    }
    buttons[Math.min(Math.max(index + step, 0), buttons.length - 1)]?.focus();
  };

  return (
    <div className="w-[18.5rem]">
      <label className="flex h-9 items-center gap-2 rounded-md border border-line bg-panel px-2.5 focus-within:border-line-strong">
        <MagnifyingGlass size={14} className="shrink-0 text-subtle" />
        <input
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the picker opens to search
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && matches[0]) {
              e.preventDefault();
              onPick(matches[0]);
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              grid.current?.querySelector("button")?.focus();
            } else if (e.key === "Escape" && onCancel) {
              e.preventDefault();
              onCancel();
            }
          }}
          placeholder={m.editor_emoji_search()}
          aria-label={m.editor_emoji_search()}
          className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-subtle"
        />
      </label>
      <div
        ref={grid}
        role="group"
        aria-label={m.editor_emoji()}
        onKeyDown={(e) => {
          if (e.key === "Escape" && onCancel) {
            e.preventDefault();
            onCancel();
          } else move(e);
        }}
        className="mt-2 grid max-h-56 grid-cols-8 gap-0.5 overflow-y-auto"
      >
        {matches.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(emoji)}
            aria-label={emoji}
            aria-pressed={selected === undefined ? undefined : selected === emoji}
            className="flex size-8 items-center justify-center rounded-md text-xl hover:bg-hover focus-visible:bg-hover aria-pressed:bg-active"
          >
            {emoji}
          </button>
        ))}
      </div>
      {matches.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">{m.editor_emoji_no_match()}</p>
      ) : null}
    </div>
  );
}
