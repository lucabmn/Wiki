import { Badge } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { Input } from "@octavo/ui/input";
import { Select } from "@octavo/ui/select";
import { Sheet } from "@octavo/ui/sheet";
import { Spinner } from "@octavo/ui/spinner";
import { toast } from "@octavo/ui/toast";
import { ClockCounterClockwise, DownloadSimple, MagnifyingGlass } from "@phosphor-icons/react";
import { keepPreviousData, useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { errorMessage } from "#/components/shell/network-status.tsx";
import { SettingsPage } from "#/features/settings/settings-page.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import {
  ACTOR_LABELS,
  type ActorType,
  actionLabel,
  type AuditGroup,
  GROUP_LABELS,
  metadataSummary,
} from "./actions.ts";

type Entry = Awaited<ReturnType<typeof client.audit.list>>["items"][number];
type Filter = Parameters<typeof client.audit.export>[0];

const PAGE_SIZE = 50;
const ALL = "all";

const timeFormat = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const fullTimeFormat = new Intl.DateTimeFormat("en", { dateStyle: "full", timeStyle: "long" });

/** `yyyy-mm-dd` from a date input, as local midnight; `endOfDay` gives the next midnight (exclusive bound). */
function dayBound(value: string, endOfDay = false): Date | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d + (endOfDay ? 1 : 0));
}

function ActorBadge({ type }: { type: ActorType }) {
  return (
    <Badge tone={type === "user" ? "neutral" : type === "system" ? "neutral" : "mark"}>
      {ACTOR_LABELS[type]}
    </Badge>
  );
}

function Detail({ entry, onClose }: { entry: Entry | null; onClose: () => void }) {
  const rows: [string, React.ReactNode][] = entry
    ? [
        ["When", fullTimeFormat.format(entry.createdAt)],
        [
          "Who",
          <span key="who" className="flex flex-wrap items-center gap-2">
            {entry.actorLabel}
            <ActorBadge type={entry.actorType} />
          </span>,
        ],
        ["What", actionLabel(entry.action)],
        [
          "Action",
          <code key="a" className="font-mono text-xs">
            {entry.action}
          </code>,
        ],
        ["Target", entry.targetLabel ?? entry.targetId ?? "—"],
        ["Target type", entry.targetType ?? "—"],
        [
          "IP address",
          entry.ip ? (
            <code key="ip" className="font-mono text-xs">
              {entry.ip}
            </code>
          ) : (
            "—"
          ),
        ],
        ["Device", entry.userAgent ?? "—"],
        [
          "Event ID",
          <code key="id" className="font-mono text-xs break-all">
            {entry.id}
          </code>,
        ],
      ]
    : [];
  return (
    <Sheet
      open={entry !== null}
      onOpenChange={(open) => !open && onClose()}
      title={entry ? actionLabel(entry.action) : ""}
      icon={<ClockCounterClockwise size={16} />}
      className="md:w-[min(30rem,calc(100vw-1rem))]!"
    >
      {entry ? (
        <div className="flex-1 overflow-y-auto p-5">
          <dl className="grid grid-cols-[7rem_1fr] gap-x-4 gap-y-3 text-sm">
            {rows.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted">{label}</dt>
                <dd className="min-w-0 break-words text-fg">{value}</dd>
              </div>
            ))}
          </dl>
          {Object.keys(entry.metadata).length > 0 ? (
            <>
              <h3 className="mt-6 text-sm font-semibold text-fg">Details</h3>
              <pre className="mt-2 overflow-x-auto rounded-md border border-line bg-raised p-3 font-mono text-xs text-fg">
                {JSON.stringify(entry.metadata, null, 2)}
              </pre>
            </>
          ) : null}
        </div>
      ) : null}
    </Sheet>
  );
}

export function AuditLog() {
  const [actorType, setActorType] = useState<ActorType | typeof ALL>(ALL);
  const [group, setGroup] = useState<AuditGroup | typeof ALL>(ALL);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const q = useDeferredValue(text.trim());
  const [selected, setSelected] = useState<Entry | null>(null);

  const fromDate = dayBound(from);
  const toDate = dayBound(to, true);
  const filter: Filter = {
    ...(actorType !== ALL ? { actorType } : {}),
    ...(group !== ALL ? { group } : {}),
    ...(fromDate ? { from: fromDate } : {}),
    ...(toDate ? { to: toDate } : {}),
    ...(q ? { q } : {}),
  };

  const list = useInfiniteQuery({
    ...orpc.audit.list.infiniteOptions({
      input: (cursor: string | undefined) => ({ ...filter, limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) }),
      initialPageParam: undefined,
      getNextPageParam: (last) => last.nextCursor ?? undefined,
    }),
    placeholderData: keepPreviousData,
  });

  const download = useMutation({
    mutationFn: () => client.audit.export(filter),
    onSuccess: (result) => {
      const blob = new Blob([result.csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `octavo-audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast.add({
        title: `Exported ${result.rows.toLocaleString("en")} events`,
        description: result.truncated ? "Newest events only. Narrow the dates for more." : undefined,
      });
    },
    onError: (failure) =>
      toast.add({ title: "Export failed", description: errorMessage(failure), type: "error" }),
  });

  const entries = list.data?.pages.flatMap((p) => p.items) ?? [];
  const filtered = actorType !== ALL || group !== ALL || from || to || q;

  return (
    <SettingsPage
      title="Audit log"
      actions={
        <Button onClick={() => download.mutate()} disabled={download.isPending}>
          {download.isPending ? <Spinner label="Exporting" /> : <DownloadSimple size={16} aria-hidden />}
          Export CSV
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="relative col-span-2 sm:col-span-4">
            <MagnifyingGlass
              size={16}
              className="pointer-events-none absolute top-2.5 left-3 text-muted"
              aria-hidden
            />
            <Input
              type="search"
              value={text}
              onChange={(e) => setText(e.currentTarget.value)}
              placeholder="Search"
              aria-label="Search the audit log"
              className="pl-9"
            />
          </div>
          <Select<ActorType | typeof ALL>
            aria-label="Actor type"
            value={actorType}
            onValueChange={setActorType}
            options={[
              { value: ALL, label: "Anyone" },
              ...(Object.keys(ACTOR_LABELS) as ActorType[]).map((v) => ({
                value: v,
                label: ACTOR_LABELS[v],
              })),
            ]}
          />
          <Select<AuditGroup | typeof ALL>
            aria-label="Kind of event"
            value={group}
            onValueChange={setGroup}
            options={[
              { value: ALL, label: "All events" },
              ...(Object.keys(GROUP_LABELS) as AuditGroup[]).map((v) => ({
                value: v,
                label: GROUP_LABELS[v],
              })),
            ]}
          />
          <Input
            type="date"
            aria-label="From date"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.currentTarget.value)}
          />
          <Input
            type="date"
            aria-label="To date"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.currentTarget.value)}
          />
        </div>

        {list.isPending ? (
          <p className="py-6 text-sm text-muted">Loading…</p>
        ) : list.isError ? (
          <p className="py-6 text-sm text-danger">
            {errorMessage(list.error, "The audit log could not be loaded.")}
          </p>
        ) : entries.length === 0 ? (
          <p className="py-6 text-sm text-muted">{filtered ? "No matching events" : "No events yet"}</p>
        ) : (
          <div className={list.isPlaceholderData ? "opacity-60 transition-opacity" : undefined}>
            <table className="w-full table-fixed border-y border-line text-sm">
              <thead className="sr-only sm:not-sr-only">
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th scope="col" className="w-28 py-2 pr-3 font-medium">
                    Time
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Event
                  </th>
                  <th scope="col" className="hidden w-40 py-2 pr-3 font-medium md:table-cell">
                    Target
                  </th>
                  <th scope="col" className="hidden w-28 py-2 font-medium lg:table-cell">
                    IP address
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {entries.map((e) => {
                  const summary = metadataSummary(e.action, e.metadata);
                  return (
                    <tr
                      key={e.id}
                      className="cursor-pointer align-top hover:bg-hover"
                      onClick={() => setSelected(e)}
                    >
                      <td className="py-2.5 pr-3 text-xs whitespace-nowrap text-muted tabular-nums">
                        <time dateTime={e.createdAt.toISOString()}>{timeFormat.format(e.createdAt)}</time>
                      </td>
                      <td className="min-w-0 py-2.5 pr-3">
                        <button
                          type="button"
                          className="block w-full min-w-0 rounded-xs text-left"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelected(e);
                          }}
                        >
                          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="truncate font-medium text-fg">{e.actorLabel}</span>
                            <ActorBadge type={e.actorType} />
                          </span>
                          <span className="mt-0.5 block truncate text-muted">
                            {actionLabel(e.action)}
                            {summary ? ` · ${summary}` : ""}
                            <span className="md:hidden">{e.targetLabel ? ` · ${e.targetLabel}` : ""}</span>
                          </span>
                        </button>
                      </td>
                      <td
                        className="hidden truncate py-2.5 pr-3 text-muted md:table-cell"
                        title={e.targetLabel ?? undefined}
                      >
                        {e.targetLabel ?? "—"}
                      </td>
                      <td className="hidden truncate py-2.5 font-mono text-xs text-muted lg:table-cell">
                        {e.ip ?? "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="flex items-center justify-between gap-3 pt-4 text-sm text-muted">
              <span>
                {entries.length.toLocaleString("en")} {entries.length === 1 ? "event" : "events"}
                {list.hasNextPage ? " so far" : ""}
              </span>
              {list.hasNextPage ? (
                <Button
                  size="sm"
                  onClick={() => void list.fetchNextPage()}
                  disabled={list.isFetchingNextPage}
                >
                  {list.isFetchingNextPage ? <Spinner label="Loading" /> : null}
                  Load more
                </Button>
              ) : null}
            </div>
          </div>
        )}
      </div>
      <Detail entry={selected} onClose={() => setSelected(null)} />
    </SettingsPage>
  );
}
