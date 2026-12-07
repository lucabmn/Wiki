import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { FileText, Globe, MagnifyingGlass } from "@phosphor-icons/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { normalizeHref, pageHref, toHref } from "./links.ts";
import { findPages, type PageHit } from "./page-search.ts";

export type PickedLink = { href: string; title: string };

type Option = { key: string; kind: "url"; href: string } | { key: string; kind: "page"; page: PageHit };

/** Input that reads like an address rather than a page title. */
const looksLikeAddress = (value: string) =>
  /^(https?:\/\/|mailto:|www\.|\/)/i.test(value.trim()) || /^[^\s]+\.[a-z]{2,}(\/\S*)?$/i.test(value.trim());

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return debounced;
}

export function PageIcon({ icon }: { icon: string | null }) {
  return icon ? (
    <span className="flex size-5 shrink-0 items-center justify-center text-base leading-none" aria-hidden>
      {icon}
    </span>
  ) : (
    <FileText size={18} className="shrink-0 text-muted" aria-hidden />
  );
}

/**
 * One field for both kinds of links: typing searches pages by title, pasting an address offers
 * that address. Arrow keys choose, Enter applies, Escape cancels.
 */
export function LinkPicker({
  initial = "",
  onPick,
  onCancel,
}: {
  initial?: string;
  onPick: (link: PickedLink) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const query = useDebounced(looksLikeAddress(value) ? "" : value.trim(), 120);
  const pages = useQuery({
    queryKey: ["editor", "link-pages", query],
    queryFn: () => findPages(query),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const address = value.trim() && normalizeHref(value) ? toHref(value) : null;
  const options: Option[] = [
    ...(address && looksLikeAddress(value) ? [{ key: "url", kind: "url" as const, href: address }] : []),
    ...(looksLikeAddress(value) ? [] : (pages.data ?? [])).map((page) => ({
      key: page.id,
      kind: "page" as const,
      page,
    })),
    ...(address && !looksLikeAddress(value) ? [{ key: "url", kind: "url" as const, href: address }] : []),
  ];
  const active = Math.min(index, Math.max(0, options.length - 1));

  const choose = (option: Option | undefined) => {
    if (!option) {
      setError(true);
      return;
    }
    if (option.kind === "url") onPick({ href: option.href, title: value.trim() });
    else onPick({ href: pageHref(option.page.id), title: option.page.title });
  };

  const optionId = (i: number) => `${listId}-${i}`;
  const recent = !value.trim();

  return (
    <div className="flex w-[min(24rem,calc(100vw-1.5rem))] flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3">
        <MagnifyingGlass size={16} className="shrink-0 text-subtle" aria-hidden />
        <input
          ref={input}
          value={value}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={options.length ? optionId(active) : undefined}
          aria-label={m.editor_link_field_aria()}
          aria-invalid={error || undefined}
          placeholder={m.editor_link_field_placeholder()}
          onChange={(e) => {
            setValue(e.target.value);
            setIndex(0);
            setError(false);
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
          className="h-11 min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-subtle"
        />
      </div>
      <div
        id={listId}
        role="listbox"
        aria-label={m.editor_link_list_aria()}
        className="max-h-72 overflow-y-auto p-1"
      >
        {recent && options.length ? (
          <p className="px-2 pt-1.5 pb-1 text-xs text-subtle">{m.editor_link_recent()}</p>
        ) : null}
        {options.map((option, i) => (
          <div
            key={option.key}
            id={optionId(i)}
            role="option"
            aria-selected={i === active}
            onMouseDown={(e) => e.preventDefault()}
            onMouseMove={() => i !== active && setIndex(i)}
            onClick={() => choose(option)}
            className={cx(
              "flex h-9 cursor-default items-center gap-2.5 rounded-md px-2 text-sm",
              i === active && "bg-hover",
            )}
          >
            {option.kind === "url" ? (
              <>
                <Globe size={18} className="shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-fg">{option.href}</span>
              </>
            ) : (
              <>
                <PageIcon icon={option.page.icon} />
                <span className="min-w-0 flex-1 truncate text-fg">{option.page.title}</span>
                <span className="max-w-[40%] shrink-0 truncate text-xs text-subtle">
                  {option.page.spaceName}
                </span>
              </>
            )}
          </div>
        ))}
        {!options.length ? (
          <p className={cx("px-2 py-2 text-sm", error ? "text-danger" : "text-muted")}>
            {pages.isFetching
              ? m.editor_link_searching()
              : value.trim()
                ? m.editor_link_no_page()
                : m.editor_link_type_title()}
          </p>
        ) : null}
      </div>
    </div>
  );
}
