import { MAX_MEMORY_TAGS, normalizeTags } from "@octavo/core/memory-options";
import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { X } from "@phosphor-icons/react";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import type { MemoryTagCount } from "./memory-params.ts";

/** Tags are quiet pills with a hash; link chips are bordered rectangles with an icon. */
const pill =
  "inline-flex h-6 max-w-[12rem] min-w-0 items-center rounded-pill bg-hover px-2 text-xs text-muted";

export function TagLabel({ tag }: { tag: string }) {
  return (
    <span className="truncate">
      <span aria-hidden className="text-subtle">
        #
      </span>
      {tag}
    </span>
  );
}

/** An entry's tags; each one filters the list by it. */
export function TagChips({
  tags,
  active,
  onSelect,
}: {
  tags: string[];
  /** The tag the list is filtered by. */
  active?: string;
  onSelect: (tag: string) => void;
}) {
  if (!tags.length) return null;
  return (
    <ul aria-label={m.notes_tags_aria()} className="flex min-w-0 flex-wrap items-center gap-1">
      {tags.map((tag) => (
        <li key={tag} className="min-w-0">
          <button
            type="button"
            aria-label={m.notes_tags_filter_aria({ tag })}
            aria-pressed={tag === active}
            onClick={() => onSelect(tag)}
            className={cx(
              pill,
              "relative z-10 transition-colors duration-(--dur-fast) hover:bg-active hover:text-fg",
              "[@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-y-2 [@media(pointer:coarse)]:after:inset-x-0",
              tag === active && "bg-active text-fg",
            )}
          >
            <TagLabel tag={tag} />
          </button>
        </li>
      ))}
    </ul>
  );
}

const SUGGESTIONS = 6;

/**
 * Add and remove tags: type and press Enter or comma, pick a suggestion with the arrow keys, Backspace in the
 * empty field removes the last tag. Tags are stored lower case, at most five.
 */
export function TagEditor({
  value,
  onChange,
  suggestions,
  onDone,
  autoFocus,
  label = m.notes_tags_aria(),
  className,
}: {
  value: string[];
  onChange: (tags: string[]) => void;
  /** Tags in use, most used first. */
  suggestions: MemoryTagCount[];
  /** Shows a Done button; Escape in the empty field calls it too. */
  onDone?: () => void;
  autoFocus?: boolean;
  label?: string;
  className?: string;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const full = value.length >= MAX_MEMORY_TAGS;

  useEffect(() => {
    if (!autoFocus) return;
    // After a menu closes it hands focus back to its trigger; take it once that is done.
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);

  const options = useMemo(() => {
    const query = normalizeTags([draft])[0] ?? "";
    return suggestions
      .filter((s) => !value.includes(s.tag) && (!query || s.tag.includes(query)))
      .slice(0, SUGGESTIONS);
  }, [suggestions, value, draft]);
  const showList = open && !full && options.length > 0;

  const add = (raw: string) => {
    const next = normalizeTags([...value, ...raw.split(",")]);
    if (next.length !== value.length || next.some((t, i) => t !== value[i])) onChange(next);
    setDraft("");
    setActive(-1);
  };
  const remove = (tag: string) => {
    onChange(value.filter((t) => t !== tag));
    inputRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!options.length) return;
      event.preventDefault();
      setOpen(true);
      // -1 is the field itself; the keys cycle through it and the suggestions.
      const n = options.length;
      setActive((i) => (event.key === "ArrowDown" ? (i + 1 >= n ? -1 : i + 1) : i - 1 < -1 ? n - 1 : i - 1));
      return;
    }
    if (event.key === "Enter" || event.key === ",") {
      const pick = active >= 0 ? options[active]?.tag : undefined;
      if (pick || draft.trim()) {
        event.preventDefault();
        add(pick ?? draft);
      } else if (event.key === "Enter" && onDone) {
        event.preventDefault();
        onDone();
      }
      return;
    }
    if (event.key === "Backspace" && !draft && value.length) {
      event.preventDefault();
      onChange(value.slice(0, -1));
      return;
    }
    if (event.key === "Escape") {
      // Nothing left to undo here: let a surrounding sheet or dialog close.
      if (!(showList && active >= 0) && !draft && !onDone) return;
      event.preventDefault();
      event.stopPropagation();
      if (showList && active >= 0) setActive(-1);
      else if (draft) setDraft("");
      else onDone?.();
    }
  };

  const listId = `${id}-list`;
  const optionId = (i: number) => `${id}-opt-${i}`;

  return (
    <div className={cx("relative z-10 flex flex-col gap-1.5", className)}>
      <div className="flex flex-wrap items-center gap-1.5">
        <div
          className={cx(
            "flex min-h-9 min-w-0 flex-1 flex-wrap items-center gap-1 rounded-md border border-line bg-raised px-1.5 py-1",
            "transition-[border-color] duration-(--dur-fast) focus-within:border-line-strong hover:border-line-strong",
            "[@media(pointer:coarse)]:min-h-10",
          )}
        >
          {value.map((tag) => (
            <span key={tag} className={cx(pill, "gap-0.5 pr-0.5 text-fg")}>
              <TagLabel tag={tag} />
              <button
                type="button"
                aria-label={m.notes_tags_remove_aria({ tag })}
                onClick={() => remove(tag)}
                className="relative inline-flex size-5 shrink-0 items-center justify-center rounded-pill text-subtle hover:bg-active hover:text-fg [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-2.5"
              >
                <X size={10} weight="bold" />
              </button>
            </span>
          ))}
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => {
              const text = e.target.value;
              if (text.includes(",")) add(text);
              else {
                setDraft(text);
                setActive(-1);
                setOpen(true);
              }
            }}
            onKeyDown={onKeyDown}
            onFocus={() => setOpen(true)}
            onBlur={() => {
              setOpen(false);
              if (draft.trim()) add(draft);
            }}
            disabled={full}
            placeholder={
              full
                ? m.notes_tags_placeholder_full({ count: MAX_MEMORY_TAGS, max: MAX_MEMORY_TAGS })
                : value.length
                  ? m.notes_tags_placeholder_more()
                  : m.notes_tags_placeholder()
            }
            aria-label={label}
            role="combobox"
            aria-expanded={showList}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="done"
            className="h-6 min-w-20 flex-1 bg-transparent px-1 text-sm text-fg outline-none placeholder:text-subtle disabled:placeholder:text-subtle"
          />
        </div>
        {onDone ? (
          <button
            type="button"
            onClick={onDone}
            className="inline-flex h-9 items-center rounded-md px-2.5 text-sm font-medium text-muted hover:bg-active hover:text-fg [@media(pointer:coarse)]:h-10"
          >
            {m.notes_tags_done()}
          </button>
        ) : null}
      </div>
      <ul
        id={listId}
        role="listbox"
        aria-label={m.notes_tags_suggested_aria()}
        hidden={!showList}
        className="flex flex-wrap gap-1"
      >
        {options.map((option, i) => (
          <li
            key={option.tag}
            id={optionId(i)}
            role="option"
            aria-selected={i === active}
            // Keep focus in the field; the click still picks the tag.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => add(option.tag)}
            className={cx(
              pill,
              "cursor-default gap-1.5 hover:bg-active hover:text-fg [@media(pointer:coarse)]:h-8",
              i === active && "bg-active text-fg ring-1 ring-line-strong",
            )}
          >
            <TagLabel tag={option.tag} />
            <span className="text-subtle tabular-nums">{option.count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
