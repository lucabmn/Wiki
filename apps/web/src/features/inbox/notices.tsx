import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { IconButton } from "@octavo/ui/icon-button";
import { toast } from "@octavo/ui/toast";
import {
  At,
  Bell,
  BookOpen,
  Brain,
  ChatCircle,
  CheckSquare,
  ClockCountdown,
  type Icon,
  SealCheck,
  X,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { memorySearchSchema, sinceLabel } from "#/features/notes/memory-params.ts";
import { shortDay } from "#/features/tasks/days.ts";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";

type Notices = AppOutputs["inbox"]["notices"];
type Notice = Notices["items"][number];

export const noticesQuery = orpc.inbox.notices.queryOptions({ input: { limit: 50 } });
export const unreadNoticesQuery = orpc.inbox.unreadCount.queryOptions();

/** A notice link such as `/memory?via=Claude&since=2026-12-07`, as typed search params of /memory. */
function memorySearch(link: string) {
  const url = new URL(link, "http://octavo.invalid");
  if (url.pathname !== "/memory") return null;
  return memorySearchSchema.parse(Object.fromEntries(url.searchParams));
}

/** A notice link such as `/pages/<id>#comments`, as a route of the app. */
function pageLink(link: string) {
  const [, pageId, hash] = /^\/pages\/([A-Za-z0-9_-]+)(?:#([a-z-]+))?$/.exec(link) ?? [];
  return pageId ? { pageId, hash } : null;
}

function useNoticeActions() {
  const queryClient = useQueryClient();
  const key = noticesQuery.queryKey;
  const countKey = unreadNoticesQuery.queryKey;
  const change = async (apply: (items: Notice[]) => Notice[]) => {
    await queryClient.cancelQueries({ queryKey: key });
    const previous = queryClient.getQueryData<Notices>(key);
    const previousCount = queryClient.getQueryData<{ count: number }>(countKey);
    queryClient.setQueryData<Notices>(key, (data) => (data ? { ...data, items: apply(data.items) } : data));
    const items = queryClient.getQueryData<Notices>(key)?.items;
    if (items) queryClient.setQueryData(countKey, { count: items.filter((n) => !n.readAt).length });
    return { previous, previousCount };
  };
  const rollback = (context?: Awaited<ReturnType<typeof change>>) => {
    if (context?.previous) queryClient.setQueryData(key, context.previous);
    if (context?.previousCount) queryClient.setQueryData(countKey, context.previousCount);
  };
  const settle = () => queryClient.invalidateQueries({ queryKey: orpc.inbox.key() });

  const markRead = useMutation({
    mutationFn: (id?: string) => client.inbox.markRead(id ? { id } : {}),
    onMutate: (id) =>
      change((items) =>
        items.map((n) => (!id || n.id === id ? { ...n, readAt: n.readAt ?? new Date() } : n)),
      ),
    onError: (_error, _id, context) => rollback(context),
    onSettled: settle,
  });
  const dismiss = useMutation({
    mutationFn: (id: string) => client.inbox.dismiss({ id }),
    onMutate: (id) => change((items) => items.filter((n) => n.id !== id)),
    onError: (error, _id, context) => {
      rollback(context);
      toast.add({
        title: m.inbox_notice_toast_not_removed(),
        description: errorMessage(error),
        type: "error",
      });
    },
    onSettled: settle,
  });
  return { markRead, dismiss };
}

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const isDay = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** "Claude remembered 3 things", "Claude remembered 2 things and updated 1", "Claude forgot 1 thing". */
function memoryActivityTitle(data: Record<string, unknown>): string {
  // Rows stored before the server left the name out carry this English text for a client without one.
  const named =
    typeof data.client === "string" && data.client.trim() !== "An AI client" && data.client.trim();
  const client = named || m.inbox_notice_client_unknown();
  const created = num(data.created) ?? 0;
  const updated = num(data.updated) ?? 0;
  const forgotten = num(data.forgotten) ?? 0;
  if (created && updated && forgotten) {
    return m.inbox_notice_memory_created_updated_forgotten({ client, created, updated, forgotten });
  }
  if (created && updated) return m.inbox_notice_memory_created_updated({ client, created, updated });
  if (created && forgotten) return m.inbox_notice_memory_created_forgotten({ client, created, forgotten });
  if (updated && forgotten) return m.inbox_notice_memory_updated_forgotten({ client, updated, forgotten });
  if (created) return m.inbox_notice_memory_created({ client, created });
  if (updated) return m.inbox_notice_memory_updated({ client, updated });
  if (forgotten) return m.inbox_notice_memory_forgotten({ client, forgotten });
  return m.inbox_notice_memory_changed({ client });
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Who did what on which page; null for kinds that are not about one page. */
function pageNoticeView(kind: string, data: Record<string, unknown>): NoticeView | null {
  const names = {
    actor: text(data.actor) || m.comments_former_member(),
    title: text(data.pageTitle) || m.common_untitled(),
  };
  const due = isDay(data.dueOn) ? m.notifications_notice_due({ date: shortDay(data.dueOn) }) : undefined;
  switch (kind) {
    case "page.mention":
      return {
        icon: At,
        tint: "var(--info)",
        title: data.inComment
          ? m.notifications_notice_mention_comment(names)
          : m.notifications_notice_mention(names),
      };
    case "task.assigned":
      return {
        icon: CheckSquare,
        tint: "var(--success)",
        title: m.notifications_notice_task(names),
        detail: due,
      };
    case "comment.new":
      return { icon: ChatCircle, tint: "var(--fg-muted)", title: m.notifications_notice_comment(names) };
    case "read.requested":
      return {
        icon: BookOpen,
        tint: "var(--mark-strong)",
        title: m.notifications_notice_read(names),
        detail: due,
      };
    default:
      return null;
  }
}

type NoticeView = { icon: Icon; tint: string; title: string; detail?: string };

/**
 * Icon, tint and wording per notice kind, worded here from `kind` and `data` so it follows the person's
 * language. A kind this app does not know yet gets a plain row with the server's title.
 */
function noticeView(notice: Notice): NoticeView {
  const kind = notice.kind as string;
  const data = (notice.data ?? {}) as Record<string, unknown>;
  const aboutPage = pageNoticeView(kind, data);
  if (aboutPage) return aboutPage;
  if (kind === "memory.activity") {
    return { icon: Brain, tint: "var(--space-plum)", title: memoryActivityTitle(data) };
  }
  if (kind === "memory.retention_cap") {
    const entries = num(data.entries);
    const months = num(data.months);
    if (entries === null || !isDay(data.deleteOn)) {
      return {
        icon: ClockCountdown,
        tint: "var(--danger)",
        title: m.inbox_notice_retention_title_generic(),
      };
    }
    return {
      icon: ClockCountdown,
      tint: "var(--danger)",
      title: m.inbox_notice_retention_title({ count: entries, date: sinceLabel(data.deleteOn) }),
      detail: months ? m.inbox_notice_retention_detail_limit({ months }) : m.inbox_notice_retention_detail(),
    };
  }
  if (kind === "review.due") {
    return {
      icon: SealCheck,
      tint: "var(--mark-strong)",
      title: m.inbox_notice_review_due({ count: num(data.pages) ?? notice.count }),
    };
  }
  return { icon: Bell, tint: "var(--fg-muted)", title: notice.title || m.inbox_notice_fallback_title() };
}

function NoticeRow({
  notice,
  onOpen,
  onDismiss,
}: {
  notice: Notice;
  onOpen: () => void;
  onDismiss: () => void;
}) {
  const unread = !notice.readAt;
  const view = noticeView(notice);
  const search = memorySearch(notice.link);
  const page = pageLink(notice.link);
  // Only app paths become links.
  const internal = notice.link.startsWith("/") && !notice.link.startsWith("//");
  const body = (
    <>
      <span
        aria-hidden
        className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md"
        style={{ color: view.tint, background: `color-mix(in oklab, ${view.tint} 14%, transparent)` }}
      >
        <view.icon size={15} weight="fill" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cx("text-sm break-words", unread ? "font-medium text-fg" : "text-muted")}>
          {unread ? <span className="sr-only">{m.inbox_notice_unread_prefix()} </span> : null}
          {view.title}
        </span>
        {view.detail ? <span className="text-xs text-muted">{view.detail}</span> : null}
        <TimeAgo date={notice.updatedAt} className="text-xs text-subtle" />
      </span>
    </>
  );
  const rowClass =
    "flex min-w-0 flex-1 items-start gap-3 rounded-md py-2.5 pr-1 pl-3 transition-colors duration-(--dur-fast)";
  return (
    <li className="group relative flex items-start">
      {unread ? (
        <span
          aria-hidden
          className="absolute top-1/2 -left-0.5 size-1.5 -translate-y-1/2 rounded-full bg-mark"
        />
      ) : null}
      {search ? (
        <Link to="/memory" search={search} onClick={onOpen} className={cx(rowClass, "hover:bg-hover")}>
          {body}
        </Link>
      ) : page ? (
        <Link
          to="/pages/$pageId"
          params={{ pageId: page.pageId }}
          hash={page.hash}
          onClick={onOpen}
          className={cx(rowClass, "hover:bg-hover")}
        >
          {body}
        </Link>
      ) : internal ? (
        <a href={notice.link} onClick={onOpen} className={cx(rowClass, "hover:bg-hover")}>
          {body}
        </a>
      ) : (
        <div className={rowClass}>{body}</div>
      )}
      <IconButton
        label={m.inbox_notice_remove({ title: view.title })}
        size="sm"
        onClick={onDismiss}
        className="mt-2 mr-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:size-10"
      >
        <X size={14} />
      </IconButton>
    </li>
  );
}

/** Notices above the proposals ("Claude remembered 3 things", retention); opening one reads it. */
export function NoticeList() {
  const { data } = useQuery(noticesQuery);
  const { markRead, dismiss } = useNoticeActions();
  const items = data?.items ?? [];
  if (!items.length) return null;
  const unread = items.filter((n) => !n.readAt).length;
  const heading = items.every((n) => (n.kind as string).startsWith("memory."))
    ? m.nav_memory()
    : m.inbox_notices_heading();
  return (
    <section aria-label={heading} className="border-b border-line px-2 pt-3 pb-2">
      <div className="flex h-7 items-center justify-between px-3">
        <h2 className="text-xs font-medium text-subtle">{heading}</h2>
        {unread ? (
          <button
            type="button"
            onClick={() => markRead.mutate(undefined)}
            className="rounded-sm text-xs text-muted hover:text-fg [@media(pointer:coarse)]:h-10"
          >
            {m.inbox_notices_mark_all_read()}
          </button>
        ) : null}
      </div>
      <ul className="flex flex-col gap-px">
        {items.map((notice) => (
          <NoticeRow
            key={notice.id}
            notice={notice}
            onOpen={() => {
              if (!notice.readAt) markRead.mutate(notice.id);
            }}
            onDismiss={() => dismiss.mutate(notice.id)}
          />
        ))}
      </ul>
    </section>
  );
}
