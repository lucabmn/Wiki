import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { getLocale } from "@octavo/i18n/locale";
import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { IconButton } from "@octavo/ui/icon-button";
import { Menu, MenuItem, MenuSeparator } from "@octavo/ui/menu";
import { Skeleton } from "@octavo/ui/skeleton";
import {
  Brain,
  ClockCountdown,
  DotsThree,
  Eye,
  EyeSlash,
  FileText,
  LockKey,
  PencilSimple,
  PushPin,
  PushPinSlash,
  Tag,
  Trash,
} from "@phosphor-icons/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { memo, type ReactNode, useMemo, useState } from "react";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { timeAgo } from "#/lib/format.ts";
import { AiMark } from "./marks.tsx";
import type { MemoryPatch } from "./memory-cache.ts";
import { groupTimeline } from "./memory-groups.ts";
import { KindMarker, KindMenu } from "./memory-kinds.tsx";
import type { Memory, MemoryKind, MemorySort, MemoryTagCount } from "./memory-params.ts";
import { TagChips, TagEditor } from "./memory-tags.tsx";

export type EntryActions = {
  onDelete: (memory: Memory) => void;
  onKind: (memory: Memory, kind: MemoryKind | null) => void;
  onPatch: (memory: Memory, patch: MemoryPatch) => void;
  /** Filter the list by a tag. */
  onTag: (tag: string) => void;
  /** The tag the list is filtered by. */
  activeTag?: string;
  /** Tags in use, for suggestions while editing. */
  tagSuggestions: MemoryTagCount[];
};

/** Visible on hover and focus; always on touch screens, where there is no hover. */
const reveal =
  "opacity-0 transition-opacity duration-(--dur-fast) group-hover/entry:opacity-100 group-focus-within/entry:opacity-100 has-[[data-popup-open]]:opacity-100 [@media(hover:none)]:opacity-100";

const touch = "[@media(pointer:coarse)]:size-10";

/** The API cuts first lines at 160 characters; end a cut one on a word, with an ellipsis. */
const FIRST_LINE_MAX = 160;
const clip = (text: string) =>
  text.length < FIRST_LINE_MAX ? text : `${text.slice(0, text.lastIndexOf(" ")).replace(/[\s,;:.]+$/, "")}…`;

/**
 * One item of the meta line, after a dot. The line sits in a clipped box shifted left by one dot,
 * so the dot that would start a wrapped line is cut off instead of dangling.
 */
export function Meta({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center before:inline-block before:w-4 before:shrink-0 before:text-center before:text-line-strong before:content-['·'_/_'']">
      {children}
    </span>
  );
}

/** A wrapping line of `Meta` items. The padding keeps 40px touch areas of buttons inside the clipped box. */
export function MetaLine({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx("-mx-1 -mt-1.5 -mb-2 overflow-hidden px-1 py-2", className)}>
      <div className="-ml-4 flex min-w-0 flex-wrap items-center gap-y-0.5 text-xs text-subtle">
        {children}
      </div>
    </div>
  );
}

const DAY = 86_400_000;

/** "Expires in 12 days", "Expires tomorrow"; "Expired" once past (the AI no longer sees it). */
export function expiryText(memory: Pick<Memory, "expiresAt" | "expired">, now = Date.now()): string | null {
  if (memory.expired) return m.notes_expiry_expired();
  if (!memory.expiresAt) return null;
  const days = Math.max(0, Math.ceil((new Date(memory.expiresAt).getTime() - now) / DAY));
  if (days === 0) return m.notes_expiry_today();
  return days === 1 ? m.notes_expiry_tomorrow() : m.notes_expiry_days({ count: days });
}

function LinkChips({ memory }: { memory: Memory }) {
  if (!memory.links.length) return null;
  const more = memory.linkCount - memory.links.length;
  return (
    <ul aria-label={m.notes_entry_links_aria()} className="flex min-w-0 flex-wrap items-center gap-1.5">
      {memory.links.map((link) => {
        const Icon = link.isMemory ? Brain : link.isPrivate ? LockKey : FileText;
        return (
          <li key={link.id} className="min-w-0">
            <Link
              to="/pages/$pageId"
              params={{ pageId: link.id }}
              className={cx(
                "relative z-10 flex h-6 max-w-[15rem] min-w-0 items-center gap-1 rounded-sm border border-line bg-panel px-1.5 text-xs text-muted",
                "transition-colors duration-(--dur-fast) hover:border-line-strong hover:text-fg",
                "[@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-y-2 [@media(pointer:coarse)]:after:inset-x-0",
              )}
            >
              <Icon
                size={12}
                weight={link.isPrivate ? "bold" : "regular"}
                aria-hidden
                className={link.isPrivate ? "shrink-0 text-[var(--space-plum)]" : "shrink-0 text-subtle"}
              />
              <span className="truncate">{link.title || m.common_untitled()}</span>
            </Link>
          </li>
        );
      })}
      {more > 0 ? (
        <li>
          <Link
            to="/pages/$pageId"
            params={{ pageId: memory.id }}
            aria-label={m.notes_entry_links_more_aria({ count: more })}
            className="relative z-10 flex h-6 items-center rounded-sm px-1 text-xs text-subtle tabular-nums hover:text-fg [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-2"
          >
            +{more}
          </Link>
        </li>
      ) : null}
    </ul>
  );
}

function ReadSignal({ memory }: { memory: Memory }) {
  if (!memory.lastReadAt) return null;
  const at = new Date(memory.lastReadAt);
  return (
    <span className="text-xs whitespace-nowrap text-subtle">
      <ParaglideMessage
        message={m.notes_entry_read}
        inputs={{ when: timeAgo(at) }}
        markup={{
          time: ({ children }) => (
            <time dateTime={at.toISOString()} title={at.toLocaleString(getLocale())} suppressHydrationWarning>
              {children}
            </time>
          ),
        }}
      />
      {memory.readCount > 1 ? (
        <>
          {" "}
          <span aria-hidden className="text-line-strong">
            ·
          </span>{" "}
          <span aria-label={m.notes_entry_read_count_aria({ count: memory.readCount })}>
            {memory.readCount}×
          </span>
        </>
      ) : null}
    </span>
  );
}

/** Secondary actions of an entry, so the row itself stays quiet. */
function EntryMenu({
  memory,
  title,
  actions,
  onEditTags,
}: {
  memory: Memory;
  title: string;
  actions: EntryActions;
  onEditTags: () => void;
}) {
  const navigate = useNavigate();
  return (
    <Menu
      align="end"
      trigger={
        <IconButton label={m.notes_entry_more_aria({ title })} className={cx("hover:bg-active", touch)}>
          <DotsThree size={18} weight="bold" />
        </IconButton>
      }
    >
      <MenuItem
        icon={<PencilSimple size={16} />}
        onClick={() =>
          void navigate({ to: "/pages/$pageId", params: { pageId: memory.id }, search: { edit: 1 } })
        }
      >
        {m.notes_entry_edit()}
      </MenuItem>
      <MenuItem
        icon={memory.pinned ? <PushPinSlash size={16} /> : <PushPin size={16} />}
        onClick={() => actions.onPatch(memory, { pinned: !memory.pinned })}
      >
        {memory.pinned ? m.notes_entry_unpin() : m.notes_entry_pin()}
      </MenuItem>
      <MenuItem
        icon={memory.hiddenFromAi ? <Eye size={16} /> : <EyeSlash size={16} />}
        onClick={() => actions.onPatch(memory, { hiddenFromAi: !memory.hiddenFromAi })}
      >
        {memory.hiddenFromAi ? m.notes_entry_show_to_ai() : m.notes_entry_hide_from_ai()}
      </MenuItem>
      <MenuItem icon={<Tag size={16} />} onClick={onEditTags}>
        {memory.tags.length ? m.notes_entry_tags_edit() : m.notes_entry_tags_add()}
      </MenuItem>
      {memory.expiresAt && !memory.expired ? (
        <MenuItem
          icon={<ClockCountdown size={16} />}
          onClick={() => actions.onPatch(memory, { expiresAt: null })}
        >
          {m.notes_entry_keep()}
        </MenuItem>
      ) : null}
      <MenuSeparator />
      <MenuItem danger icon={<Trash size={16} />} onClick={() => actions.onDelete(memory)}>
        {m.notes_entry_delete()}
      </MenuItem>
    </Menu>
  );
}

const Entry = memo(function Entry({
  memory,
  sort,
  actions,
  rail,
  arrived,
}: {
  memory: Memory;
  sort: MemorySort;
  actions: EntryActions;
  rail: boolean;
  arrived: boolean;
}) {
  const [editingTags, setEditingTags] = useState(false);
  const title = memory.title || m.common_untitled();
  const created = sort === "created";
  const firstLine = memory.firstLine && memory.firstLine !== memory.title ? clip(memory.firstLine) : "";
  const muted = memory.hiddenFromAi || memory.expired;
  const expiry = expiryText(memory);
  // Written in the app or imported: the client name as before ("via Import"), no AI mark.
  const via = memory.aiEditedVia ? null : created ? memory.createdVia : memory.updatedVia;
  return (
    <li
      data-memory-id={memory.id}
      className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-2 [contain-intrinsic-size:auto_112px] [content-visibility:auto] md:gap-x-3"
    >
      <KindMarker
        kind={memory.kind ?? "untyped"}
        className={cx("mt-2.5", rail && "ring-4 ring-panel", muted && "opacity-45 saturate-0")}
      />
      <article className="group/entry relative isolate min-w-0 rounded-lg px-3 py-2 transition-colors duration-(--dur-fast) hover:bg-hover">
        {/* New from an AI client while watching: a tint that fades out. */}
        <span
          aria-hidden
          className={cx(
            "pointer-events-none absolute inset-0 -z-10 rounded-lg bg-mark-soft transition-opacity duration-[1600ms] ease-out",
            arrived ? "opacity-100" : "opacity-0",
          )}
        />
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1 pt-1">
            <Link
              to="/pages/$pageId"
              params={{ pageId: memory.id }}
              className={cx(
                "line-clamp-2 rounded-sm text-base leading-snug font-medium break-words after:absolute after:inset-0 after:rounded-lg",
                muted ? "text-muted" : "text-fg",
              )}
            >
              {title}
            </Link>
          </div>
          {/* Big touch buttons may overlap the meta line rather than push a one-line title's meta down. */}
          <div className="relative z-10 -mr-1.5 flex shrink-0 items-center [@media(pointer:coarse)]:-mb-3">
            <IconButton
              label={m.notes_entry_pin_aria({ title })}
              aria-pressed={memory.pinned}
              className={cx("hover:bg-active", touch, memory.pinned ? "text-fg" : reveal)}
              onClick={() => actions.onPatch(memory, { pinned: !memory.pinned })}
            >
              <PushPin size={16} weight={memory.pinned ? "fill" : "regular"} />
            </IconButton>
            <span className={cx("flex", reveal)}>
              <EntryMenu
                memory={memory}
                title={title}
                actions={actions}
                onEditTags={() => setEditingTags(true)}
              />
            </span>
          </div>
        </div>

        <MetaLine>
          <Meta>
            <KindMenu kind={memory.kind} title={title} onChange={(kind) => actions.onKind(memory, kind)} />
          </Meta>
          {memory.aiEditedVia ? (
            <Meta>
              <AiMark item={memory} className="relative z-10" />
            </Meta>
          ) : via ? (
            <Meta>{m.notes_via({ client: via })}</Meta>
          ) : null}
          <Meta>
            <TimeAgo date={created ? memory.createdAt : memory.updatedAt} />
          </Meta>
          {expiry ? (
            <Meta>
              <span className={memory.expired ? "font-medium text-muted" : undefined}>{expiry}</span>
            </Meta>
          ) : null}
        </MetaLine>

        {memory.hiddenFromAi ? (
          <div className="relative z-10 mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="inline-flex h-6 items-center gap-1 rounded-sm bg-hover px-1.5 font-medium text-muted">
              <EyeSlash size={12} weight="bold" aria-hidden />
              {m.notes_hidden_from_ai()}
            </span>
            <button
              type="button"
              onClick={() => actions.onPatch(memory, { hiddenFromAi: false })}
              aria-label={m.notes_entry_show_to_ai_aria({ title })}
              className="relative inline-flex h-6 items-center rounded-sm px-1.5 font-medium text-muted underline-offset-2 hover:bg-active hover:text-fg [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-2"
            >
              {m.notes_entry_show_to_ai()}
            </button>
          </div>
        ) : null}

        {firstLine ? (
          <p className={cx("mt-1.5 line-clamp-2 text-sm break-words", muted ? "text-subtle" : "text-muted")}>
            {firstLine}
          </p>
        ) : null}

        {editingTags ? (
          <TagEditor
            className="mt-2.5"
            label={m.notes_entry_tags_aria({ title })}
            value={memory.tags}
            suggestions={actions.tagSuggestions}
            onChange={(tags) => actions.onPatch(memory, { tags })}
            onDone={() => setEditingTags(false)}
            autoFocus
          />
        ) : null}

        {(memory.tags.length && !editingTags) || memory.links.length || memory.lastReadAt ? (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {editingTags ? null : (
                <TagChips tags={memory.tags} active={actions.activeTag} onSelect={actions.onTag} />
              )}
              <LinkChips memory={memory} />
            </div>
            <ReadSignal memory={memory} />
          </div>
        ) : null}
      </article>
    </li>
  );
});

function DayHeading({ level, children }: { level: 2 | 3; children: ReactNode }) {
  const Tag = level === 2 ? "h2" : "h3";
  return (
    <Tag className="mb-1 flex items-center gap-1.5 pl-12 text-xs font-medium text-subtle md:sticky md:top-16 md:mb-0 md:self-start md:pt-3.5 md:pl-0">
      {children}
    </Tag>
  );
}

/** Day labels sit in a gutter on wide screens and above their entries on narrow ones. */
const GUTTER = "md:grid md:grid-cols-[6.5rem_minmax(0,1fr)] md:gap-x-4";

type ListProps = {
  items: Memory[];
  /** Pinned entries, shown as their own group on top (and left out of `items`). */
  pinned: Memory[];
  /** More pinned entries than shown: a link to all of them. */
  pinnedMore?: ReactNode;
  sort: MemorySort;
  actions: EntryActions;
  /** Ids of entries that arrived from an AI client while the screen was open. */
  arrived: ReadonlySet<string>;
};

function PinnedGroup({
  pinned,
  pinnedMore,
  sort,
  actions,
  arrived,
  rail,
}: Omit<ListProps, "items"> & { rail: boolean }) {
  if (!pinned.length) return null;
  return (
    <section aria-label={m.notes_pinned()} className={GUTTER}>
      <DayHeading level={2}>
        <PushPin size={12} weight="fill" aria-hidden />
        {m.notes_pinned()}
      </DayHeading>
      <div>
        <ul className="flex flex-col gap-1">
          {pinned.map((m) => (
            <Entry
              key={m.id}
              memory={m}
              sort={sort}
              actions={actions}
              rail={rail}
              arrived={arrived.has(m.id)}
            />
          ))}
        </ul>
        {pinnedMore}
      </div>
    </section>
  );
}

export function MemoryTimeline({ items, pinned, pinnedMore, sort, actions, arrived }: ListProps) {
  const months = useMemo(
    () => groupTimeline(items, (m) => new Date(sort === "updated" ? m.updatedAt : m.createdAt)),
    [items, sort],
  );
  return (
    <div className="relative">
      {/* The rail: one hairline through every marker, fading out at both ends. Never the scroll anchor:
          it does not move when entries arrive above, the entries do. */}
      <span
        aria-hidden
        className="absolute top-4 bottom-4 [overflow-anchor:none] left-[calc(0.875rem-0.5px)] w-px bg-line-strong [mask-image:linear-gradient(transparent,#000_2rem,#000_calc(100%-2rem),transparent)] md:left-[calc(6.5rem+1rem+0.875rem-0.5px)]"
      />
      <div className="relative flex flex-col gap-8">
        <PinnedGroup
          pinned={pinned}
          pinnedMore={pinnedMore}
          sort={sort}
          actions={actions}
          arrived={arrived}
          rail
        />
        {months.map((month) => (
          <section key={month.key} aria-label={month.label ?? undefined} className="flex flex-col gap-4">
            {month.label ? (
              <h2 className={cx(GUTTER, "pl-12 md:pl-0")}>
                <span className="font-display text-base text-fg">{month.label}</span>
              </h2>
            ) : null}
            {month.days.map((day) => (
              <div key={day.key} className={GUTTER}>
                <DayHeading level={month.label ? 3 : 2}>{day.label}</DayHeading>
                <ul className="flex flex-col gap-1">
                  {day.items.map((m) => (
                    <Entry
                      key={m.id}
                      memory={m}
                      sort={sort}
                      actions={actions}
                      rail
                      arrived={arrived.has(m.id)}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

/** Sorted by title: no dates to group by, so a plain list (pinned entries still first). */
export function MemoryList({ items, pinned, pinnedMore, actions, arrived }: Omit<ListProps, "sort">) {
  return (
    <div className="flex flex-col gap-6">
      {pinned.length ? (
        <section aria-label={m.notes_pinned()}>
          <h2 className="mb-1 flex items-center gap-1.5 pl-12 text-xs font-medium text-subtle">
            <PushPin size={12} weight="fill" aria-hidden />
            {m.notes_pinned()}
          </h2>
          <ul className="flex flex-col gap-1">
            {pinned.map((m) => (
              <Entry
                key={m.id}
                memory={m}
                sort="title"
                actions={actions}
                rail={false}
                arrived={arrived.has(m.id)}
              />
            ))}
          </ul>
          {pinnedMore}
        </section>
      ) : null}
      <ul className="flex flex-col gap-1">
        {items.map((m) => (
          <Entry
            key={m.id}
            memory={m}
            sort="title"
            actions={actions}
            rail={false}
            arrived={arrived.has(m.id)}
          />
        ))}
      </ul>
    </div>
  );
}

/** Placeholder rows with the shape of real entries, so nothing jumps when they arrive. */
export function MemorySkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div aria-hidden className={cx(GUTTER, "gap-y-1")}>
      <div className="hidden md:block">
        <Skeleton className="mt-4 ml-auto h-3 w-12" />
      </div>
      <div className="flex flex-col gap-1">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-2 md:gap-x-3">
            <Skeleton className="mt-2.5 size-7" />
            <div className="flex flex-col gap-2 px-3 py-3">
              <Skeleton className={i % 2 ? "h-4 w-1/2" : "h-4 w-2/3"} />
              <Skeleton className="h-3 w-32" />
              <Skeleton className="h-3 w-5/6" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
