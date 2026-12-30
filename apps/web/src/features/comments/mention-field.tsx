import { autoUpdate, computePosition, flip, offset, shift } from "@floating-ui/dom";
import { m } from "@octavo/i18n/messages";
import { Avatar } from "@octavo/ui/avatar";
import { cx } from "@octavo/ui/cx";
import { Textarea } from "@octavo/ui/textarea";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type ComponentProps,
  type KeyboardEvent,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { pagePeopleQuery, type Person } from "#/features/tasks/person-picker.tsx";
import { type Draft, draftName, mentionAt } from "./mentions.ts";

const SHOWN = 6;

/** Writes an `@` where the cursor is, as if it had been typed; the list of people opens from it. */
export function typeAt(field: HTMLTextAreaElement | null, draft: Draft, onChange: (draft: Draft) => void) {
  if (!field) return;
  const { selectionStart: from, selectionEnd: to } = field;
  const before = draft.text.slice(0, from);
  const insert = before && !/\s$/.test(before) ? " @" : "@";
  onChange({ ...draft, text: before + insert + draft.text.slice(to) });
  field.focus();
  const caret = from + insert.length;
  // After React has written the new value.
  requestAnimationFrame(() => {
    field.setSelectionRange(caret, caret);
  });
}

type FieldProps = Omit<ComponentProps<typeof Textarea>, "value" | "onChange" | "onSelect" | "ref"> & {
  pageId: string;
  draft: Draft;
  onChange: (draft: Draft) => void;
  field: RefObject<HTMLTextAreaElement | null>;
};

/** A text field that suggests the page's readers behind `@`. */
export function MentionField({ pageId, draft, onChange, field, onKeyDown, onBlur, ...props }: FieldProps) {
  const [caret, setCaret] = useState<number | null>(null);
  /** The `@` whose list was closed with Escape. */
  const [closed, setClosed] = useState<number | null>(null);
  const [index, setIndex] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const listId = useId();

  const mention = caret === null ? null : mentionAt(draft.text, caret);
  const wanted = mention !== null && mention.start !== closed;
  const { data } = useQuery({
    ...pagePeopleQuery(pageId, mention?.query ?? "", SHOWN),
    enabled: wanted,
    placeholderData: keepPreviousData,
  });
  const people = wanted ? (data ?? []) : [];
  const open = people.length > 0;
  const active = Math.min(index, Math.max(0, people.length - 1));

  useLayoutEffect(() => {
    const el = panel.current;
    const anchor = field.current;
    if (!open || !el || !anchor) return;
    return autoUpdate(anchor, el, () => {
      void computePosition(anchor, el, {
        placement: "bottom-start",
        strategy: "fixed",
        middleware: [offset(4), flip({ padding: 8 }), shift({ padding: 8 })],
      }).then(({ x, y }) => {
        el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      });
    });
  }, [open, field]);

  const choose = (person: Person | undefined) => {
    if (!person || !mention || caret === null) return;
    const name = draftName(person.name);
    const text = `${draft.text.slice(0, mention.start)}@${name} ${draft.text.slice(caret).replace(/^ /, "")}`;
    const end = mention.start + name.length + 2;
    onChange({
      text,
      people: [...draft.people.filter((p) => p.id !== person.id), { id: person.id, name }],
    });
    setCaret(end);
    setIndex(0);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(end, end);
    });
  };

  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open && !event.nativeEvent.isComposing) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setIndex((active + (event.key === "ArrowDown" ? 1 : -1) + people.length) % people.length);
        return;
      }
      if ((event.key === "Enter" && !event.ctrlKey && !event.metaKey) || event.key === "Tab") {
        event.preventDefault();
        choose(people[active]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setClosed(mention?.start ?? null);
        return;
      }
    }
    onKeyDown?.(event);
  };

  return (
    <>
      <Textarea
        {...props}
        ref={field}
        value={draft.text}
        aria-autocomplete="list"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          onChange({ ...draft, text: e.currentTarget.value });
          setCaret(e.currentTarget.selectionStart);
          setIndex(0);
          if (closed !== null && e.currentTarget.value[closed] !== "@") setClosed(null);
        }}
        onSelect={(e) => {
          const { selectionStart, selectionEnd } = e.currentTarget;
          setCaret(selectionStart === selectionEnd ? selectionStart : null);
        }}
        onBlur={(e) => {
          setCaret(null);
          onBlur?.(e);
        }}
        onKeyDown={keys}
      />
      {open
        ? createPortal(
            <div
              ref={panel}
              id={listId}
              role="listbox"
              aria-label={m.tasks_people()}
              className="pop-motion fixed top-0 left-0 z-50 w-64 rounded-lg border border-line bg-raised p-1 shadow-pop"
            >
              {people.map((person, i) => (
                <div
                  key={person.id}
                  id={`${listId}-${i}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === active}
                  // Keep the cursor in the field.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => i !== active && setIndex(i)}
                  onClick={() => choose(person)}
                  className={cx(
                    "flex h-9 cursor-default items-center gap-2.5 rounded-md px-2 text-sm [@media(pointer:coarse)]:h-10",
                    i === active && "bg-hover",
                  )}
                >
                  <Avatar name={person.name} src={person.image} size={22} />
                  <span className="min-w-0 flex-1 truncate text-fg">{person.name}</span>
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
