import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { Avatar } from "@octavo/ui/avatar";
import { cx } from "@octavo/ui/cx";
import { Check, MagnifyingGlass, UserMinus } from "@phosphor-icons/react";
import { keepPreviousData, queryOptions, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { client } from "#/lib/orpc.ts";

export type Person = AppOutputs["tasks"]["people"][number];

/** People who can read the page, the only ones worth naming on it. */
export const pagePeopleQuery = (pageId: string, q: string, limit = 50) =>
  queryOptions({
    queryKey: ["page-people", pageId, q, limit],
    queryFn: () => client.tasks.people({ pageId, q, limit }),
    staleTime: 60_000,
  });

/**
 * Search and pick one person. Arrow keys choose, Enter applies, Escape cancels. With `onClear` the list
 * starts with "Nobody".
 */
export function PersonPicker({
  pageId,
  selectedId,
  onPick,
  onClear,
  onCancel,
}: {
  pageId: string;
  selectedId?: string | null;
  onPick: (person: Person) => void;
  onClear?: () => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState("");
  const [index, setIndex] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const people = useQuery({
    ...pagePeopleQuery(pageId, value.trim()),
    placeholderData: keepPreviousData,
  });

  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);

  const clear = onClear && !value.trim() ? [null] : [];
  const options: (Person | null)[] = [...clear, ...(people.data ?? [])];
  // The first person, not "Nobody", is what Enter picks right away.
  const active = Math.min(index ?? (options.length > 1 ? clear.length : 0), Math.max(0, options.length - 1));
  const optionId = (i: number) => `${listId}-${i}`;
  const choose = (option: Person | null | undefined) => {
    if (option === undefined) return;
    if (option) onPick(option);
    else onClear?.();
  };

  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  return (
    <div className="flex w-[min(18rem,calc(100vw-1.5rem))] flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3">
        <MagnifyingGlass size={16} className="shrink-0 text-subtle" aria-hidden />
        <input
          ref={input}
          value={value}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={options.length ? optionId(active) : undefined}
          aria-label={m.tasks_search_people()}
          placeholder={m.tasks_search_people()}
          autoComplete="off"
          onChange={(e) => {
            setValue(e.target.value);
            setIndex(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              if (options.length) setIndex((active + step + options.length) % options.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              choose(options[active]);
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onCancel();
            }
          }}
          className="h-11 min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-subtle [@media(pointer:coarse)]:text-base"
        />
      </div>
      <div id={listId} role="listbox" aria-label={m.tasks_people()} className="max-h-72 overflow-y-auto p-1">
        {options.map((person, i) => (
          <div
            key={person?.id ?? "none"}
            id={optionId(i)}
            role="option"
            tabIndex={-1}
            aria-selected={i === active}
            onMouseDown={(e) => e.preventDefault()}
            onMouseMove={() => i !== active && setIndex(i)}
            onClick={() => choose(person)}
            className={cx(
              "flex h-9 cursor-default items-center gap-2.5 rounded-md px-2 text-sm [@media(pointer:coarse)]:h-10",
              i === active && "bg-hover",
            )}
          >
            {person ? (
              <Avatar name={person.name} src={person.image} size={22} />
            ) : (
              <span className="flex size-[22px] shrink-0 items-center justify-center text-subtle">
                <UserMinus size={16} aria-hidden />
              </span>
            )}
            <span className={cx("min-w-0 flex-1 truncate", person ? "text-fg" : "text-muted")}>
              {person ? person.name : m.tasks_nobody()}
            </span>
            {person && person.id === selectedId ? (
              <Check size={14} weight="bold" className="shrink-0 text-fg" aria-hidden />
            ) : null}
          </div>
        ))}
        {options.length || people.isPending ? null : (
          <p className="px-2 py-2 text-sm text-muted">
            {people.isError ? m.tasks_people_failed() : m.tasks_no_people()}
          </p>
        )}
      </div>
    </div>
  );
}
