import type { AppOutputs } from "@octavo/api";
import { cx } from "@octavo/ui/cx";
import { IconButton } from "@octavo/ui/icon-button";
import { toast } from "@octavo/ui/toast";
import { Bell, Brain, ClockCountdown, type Icon, X } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { errorMessage } from "#/components/shell/network-status.tsx";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { MEMORY_NAME } from "#/features/notes/marks.tsx";
import { memorySearchSchema, sinceLabel } from "#/features/notes/memory-params.ts";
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
      toast.add({ title: "Not removed", description: errorMessage(error), type: "error" });
    },
    onSettled: settle,
  });
  return { markRead, dismiss };
}

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const isDay = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** Icon, tint and wording per notice kind; a kind this app does not know yet gets a plain row. */
function noticeView(notice: Notice): { icon: Icon; tint: string; title: string; detail?: string } {
  const kind = notice.kind as string;
  const data = (notice.data ?? {}) as Record<string, unknown>;
  if (kind === "memory.activity") return { icon: Brain, tint: "var(--space-plum)", title: notice.title };
  if (kind === "memory.retention_cap") {
    const entries = num(data.entries);
    const months = num(data.months);
    if (entries === null || !isDay(data.deleteOn)) {
      return { icon: ClockCountdown, tint: "var(--danger)", title: notice.title };
    }
    return {
      icon: ClockCountdown,
      tint: "var(--danger)",
      title: `${entries === 1 ? "1 entry" : `${entries} entries`} deleted on ${sinceLabel(data.deleteOn)}`,
      detail: `${months ? `Workspace limit: ${months} months. ` : ""}Restore from the trash until then.`,
    };
  }
  return { icon: Bell, tint: "var(--fg-muted)", title: notice.title || "Notice" };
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
          {unread ? <span className="sr-only">Unread: </span> : null}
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
      ) : internal ? (
        <a href={notice.link} onClick={onOpen} className={cx(rowClass, "hover:bg-hover")}>
          {body}
        </a>
      ) : (
        <div className={rowClass}>{body}</div>
      )}
      <IconButton
        label={`Remove: ${view.title}`}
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
  const heading = items.every((n) => (n.kind as string).startsWith("memory.")) ? MEMORY_NAME : "Notices";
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
            Mark all read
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
