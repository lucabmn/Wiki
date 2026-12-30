import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { Popover } from "@octavo/ui/popover";
import { Check, EyeSlash, Funnel, MagnifyingGlass, PushPin, X } from "@phosphor-icons/react";
import { type ReactNode, useId, useState } from "react";
import type { MemoryParams, MemoryShow, MemorySort, MemoryTagCount } from "./memory-params.ts";
import { sinceLabel } from "./memory-params.ts";
import { TagLabel } from "./memory-tags.tsx";

/** A search field appears once there are more tags than fit at a glance. */
const SEARCH_FROM = 8;

const SORT: { value: MemorySort; label: () => string }[] = [
  { value: "created", label: m.notes_sort_newest },
  { value: "updated", label: m.notes_sort_updated },
  { value: "title", label: m.notes_sort_title },
];

const SHOW: { value: MemoryShow | undefined; label: () => string; icon?: ReactNode }[] = [
  { value: undefined, label: m.notes_filter_show_all },
  { value: "pinned", label: m.notes_pinned, icon: <PushPin size={14} aria-hidden /> },
  { value: "hidden", label: m.notes_hidden_from_ai, icon: <EyeSlash size={14} aria-hidden /> },
];

function Option({
  selected,
  onSelect,
  children,
  role,
}: {
  selected: boolean;
  onSelect: () => void;
  children: ReactNode;
  role: "radio" | "checkbox";
}) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={selected}
      onClick={onSelect}
      className={cx(
        "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-fg outline-none select-none",
        "hover:bg-hover focus-visible:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 [@media(pointer:coarse)]:h-10",
      )}
    >
      <span className="flex w-4 shrink-0 justify-center text-fg">
        {selected ? <Check size={14} weight="bold" aria-hidden /> : null}
      </span>
      {children}
    </button>
  );
}

/**
 * Order, author, pinned / hidden and tags behind one button, so the kind chips stay the only row of filters in view.
 * Active filters show as removable chips below the toolbar.
 */
export function FilterButton({
  params,
  tags,
  clients,
  onChange,
  className,
}: {
  params: MemoryParams;
  /** Tags with counts under the other filters. */
  tags: MemoryTagCount[];
  /** AI clients that wrote entries. */
  clients: string[];
  onChange: (patch: Partial<MemoryParams>) => void;
  className?: string;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const active = (params.show ? 1 : 0) + (params.tag ? 1 : 0) + (params.via ? 1 : 0);
  const needle = query.trim().replace(/^#/, "").toLowerCase();
  const shown = needle ? tags.filter((t) => t.tag.includes(needle)) : tags;
  return (
    <Popover
      align="end"
      className="max-h-[min(36rem,75dvh)] w-[min(17rem,calc(100vw-2rem))] overflow-y-auto p-1.5"
      onOpenChange={(open) => (open ? undefined : setQuery(""))}
      trigger={
        <button
          type="button"
          aria-label={active ? m.notes_filter_button_active_aria({ count: active }) : m.notes_filter_button()}
          className={cx(
            "inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-line bg-raised px-3 text-sm text-fg",
            "transition-[border-color,background-color] duration-(--dur-fast) hover:border-line-strong data-[popup-open]:border-line-strong",
            "[@media(pointer:coarse)]:h-10",
            className,
          )}
        >
          <Funnel size={15} weight={active ? "fill" : "regular"} aria-hidden className="text-muted" />
          {m.notes_filter_button()}
          {active ? (
            <span className="min-w-5 rounded-pill bg-mark-soft px-1.5 text-xs leading-5 font-medium tabular-nums">
              {active}
            </span>
          ) : null}
        </button>
      }
    >
      <div role="radiogroup" aria-labelledby={`${id}-sort`}>
        <p id={`${id}-sort`} className="px-2 pt-1 pb-1 text-xs text-subtle">
          {m.notes_sort_aria()}
        </p>
        {SORT.map((option) => (
          <Option
            key={option.value}
            role="radio"
            selected={(params.sort ?? "created") === option.value}
            onSelect={() => onChange({ sort: option.value === "created" ? undefined : option.value })}
          >
            {option.label()}
          </Option>
        ))}
      </div>
      <div className="mx-1 my-1.5 h-px bg-line" />
      {clients.length > 1 || params.via ? (
        <>
          <div role="group" aria-labelledby={`${id}-client`}>
            <p id={`${id}-client`} className="px-2 pt-1 pb-1 text-xs text-subtle">
              {m.notes_client_filter_aria()}
            </p>
            {clients.map((name) => (
              <Option
                key={name}
                role="checkbox"
                selected={params.via === name}
                onSelect={() => onChange({ via: params.via === name ? undefined : name })}
              >
                <span className="truncate">{name}</span>
              </Option>
            ))}
          </div>
          <div className="mx-1 my-1.5 h-px bg-line" />
        </>
      ) : null}
      <div role="radiogroup" aria-labelledby={`${id}-show`}>
        <p id={`${id}-show`} className="px-2 pt-1 pb-1 text-xs text-subtle">
          {m.notes_filter_group_show()}
        </p>
        {SHOW.map((option) => (
          <Option
            key={option.value ?? "all"}
            role="radio"
            selected={params.show === option.value}
            onSelect={() => onChange({ show: option.value })}
          >
            <span className="flex flex-1 items-center gap-2">
              {option.label()}
              {option.icon ? <span className="ml-auto text-subtle">{option.icon}</span> : null}
            </span>
          </Option>
        ))}
      </div>
      <div className="mx-1 my-1.5 h-px bg-line" />
      <div role="group" aria-labelledby={`${id}-tags`}>
        <p id={`${id}-tags`} className="px-2 pt-1 pb-1 text-xs text-subtle">
          {m.notes_filter_group_tag()}
        </p>
        {tags.length > SEARCH_FROM ? (
          <div className="relative mx-0.5 mb-1">
            <MagnifyingGlass
              size={14}
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-subtle"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={m.notes_filter_tag_search()}
              aria-label={m.notes_filter_tag_search()}
              autoComplete="off"
              spellCheck={false}
              className="h-8 w-full rounded-md border border-line bg-panel pr-2 pl-8 text-sm text-fg outline-none placeholder:text-subtle focus-visible:border-line-strong [@media(pointer:coarse)]:h-10 [&::-webkit-search-cancel-button]:hidden"
            />
          </div>
        ) : null}
        <div className="max-h-60 overflow-y-auto overscroll-contain">
          {shown.length ? (
            shown.map((t) => (
              <Option
                key={t.tag}
                role="checkbox"
                selected={params.tag === t.tag}
                onSelect={() => onChange({ tag: params.tag === t.tag ? undefined : t.tag })}
              >
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <TagLabel tag={t.tag} />
                  <span className="ml-auto text-xs text-subtle tabular-nums">{t.count}</span>
                </span>
              </Option>
            ))
          ) : (
            <p className="px-2 py-2 text-sm text-subtle">
              {tags.length ? m.notes_filter_tag_no_match() : m.notes_filter_tag_empty()}
            </p>
          )}
        </div>
      </div>
    </Popover>
  );
}

function Chip({ label, onRemove, children }: { label: string; onRemove: () => void; children: ReactNode }) {
  return (
    <li>
      <span className="inline-flex h-7 items-center gap-1 rounded-pill border border-line bg-raised pr-0.5 pl-2.5 text-xs text-fg [@media(pointer:coarse)]:h-9">
        {children}
        <button
          type="button"
          aria-label={m.notes_filter_remove_aria({ filter: label })}
          onClick={onRemove}
          className="inline-flex size-6 items-center justify-center rounded-pill text-subtle hover:bg-hover hover:text-fg [@media(pointer:coarse)]:size-8"
        >
          <X size={11} weight="bold" />
        </button>
      </span>
    </li>
  );
}

/** The filters that live outside the chip row (author, show, tag, since), each removable on its own. */
export function ActiveFilters({
  params,
  onChange,
}: {
  params: MemoryParams;
  onChange: (patch: Partial<MemoryParams>) => void;
}) {
  if (!params.show && !params.tag && !params.since && !params.via) return null;
  const show = params.show === "pinned" ? m.notes_pinned() : m.notes_hidden_from_ai();
  const since = params.since ? m.notes_filter_chip_since({ date: sinceLabel(params.since) }) : "";
  return (
    <ul aria-label={m.notes_filter_active_aria()} className="flex flex-wrap items-center gap-1.5">
      {params.via ? (
        <Chip label={params.via} onRemove={() => onChange({ via: undefined })}>
          {params.via}
        </Chip>
      ) : null}
      {params.show ? (
        <Chip label={show} onRemove={() => onChange({ show: undefined })}>
          {params.show === "pinned" ? (
            <PushPin size={12} weight="fill" aria-hidden className="text-muted" />
          ) : (
            <EyeSlash size={12} weight="bold" aria-hidden className="text-muted" />
          )}
          {show}
        </Chip>
      ) : null}
      {params.tag ? (
        <Chip
          label={m.notes_filter_chip_tag({ tag: params.tag })}
          onRemove={() => onChange({ tag: undefined })}
        >
          <TagLabel tag={params.tag} />
        </Chip>
      ) : null}
      {params.since ? (
        <Chip label={since} onRemove={() => onChange({ since: undefined })}>
          {since}
        </Chip>
      ) : null}
    </ul>
  );
}
