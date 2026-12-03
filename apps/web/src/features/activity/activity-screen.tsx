import type { AppOutputs } from "@octavo/api";
import { Avatar } from "@octavo/ui/avatar";
import { Button } from "@octavo/ui/button";
import { EmptyState } from "@octavo/ui/empty-state";
import { SpaceTile } from "@octavo/ui/space-tile";
import { ChatCircle, CheckCircle, NotePencil, Plus, Trash } from "@phosphor-icons/react";
import { useSuspenseInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { NOTES_NAME, PrivateTile } from "#/features/notes/marks.tsx";
import { orpc } from "#/lib/orpc.ts";

type ActivityEvent = AppOutputs["me"]["activity"][number];

const PAGE_SIZE = 40;

export const activityQuery = orpc.me.activity.infiniteOptions({
  input: (before: Date | undefined) => ({ limit: PAGE_SIZE, ...(before ? { before } : {}) }),
  initialPageParam: undefined,
  getNextPageParam: (last: ActivityEvent[]) => (last.length === PAGE_SIZE ? last.at(-1)?.at : undefined),
});

const VERB = {
  created: { text: "created", icon: Plus },
  updated: { text: "updated", icon: NotePencil },
  published: { text: "published", icon: CheckCircle },
  commented: { text: "commented on", icon: ChatCircle },
  trashed: { text: "moved to trash", icon: Trash },
} as const;

const dayFormat = new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric" });

function dayLabel(date: Date, now = new Date()): string {
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((start(now) - start(date)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return dayFormat.format(date);
}

function groupByDay(events: ActivityEvent[]) {
  const groups: { label: string; events: ActivityEvent[] }[] = [];
  for (const event of events) {
    const label = dayLabel(new Date(event.at));
    const last = groups.at(-1);
    if (last?.label === label) last.events.push(event);
    else groups.push({ label, events: [event] });
  }
  return groups;
}

function EventRow({ event }: { event: ActivityEvent }) {
  const verb = VERB[event.type];
  const Icon = verb.icon;
  const title = event.page.title || "Untitled";
  return (
    <li className="flex gap-3 py-3">
      <span className="relative mt-0.5 shrink-0">
        <Avatar name={event.actor.name} src={event.actor.image} size={28} />
        <span className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-pill border border-line bg-panel text-muted">
          <Icon size={10} weight="bold" />
        </span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-muted">
          <span className="font-medium text-fg">{event.actor.name}</span> {verb.text}{" "}
          {event.page.trashed ? (
            <span className="text-fg">{title}</span>
          ) : (
            <Link
              to="/pages/$pageId"
              params={{ pageId: event.page.id }}
              className="font-medium text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg"
            >
              {title}
            </Link>
          )}
        </p>
        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-subtle">
          {event.page.private ? (
            <>
              <PrivateTile size={14} />
              <span>{NOTES_NAME}</span>
            </>
          ) : (
            <>
              <SpaceTile color={event.space.color} icon={event.space.icon} size={14} />
              <span>{event.space.name}</span>
            </>
          )}
          <TimeAgo date={event.at} />
        </p>
      </div>
    </li>
  );
}

export function ActivityScreen() {
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage } = useSuspenseInfiniteQuery(activityQuery);
  const events = data.pages.flat();
  const groups = groupByDay(events);

  return (
    <>
      <TopBar crumbs={[{ label: "Activity" }]} />
      <div className="mx-auto w-full max-w-3xl px-5 pt-12 pb-20 md:px-10 md:pt-16">
        <h1 className="font-display text-3xl text-fg md:text-4xl">Activity</h1>
        {events.length ? (
          <>
            {groups.map((group) => (
              <section key={group.label} className="mt-10">
                <h2 className="border-b border-line pb-2 text-sm font-medium text-muted">{group.label}</h2>
                <ul className="divide-y divide-line">
                  {group.events.map((event) => (
                    <EventRow key={event.id} event={event} />
                  ))}
                </ul>
              </section>
            ))}
            {hasNextPage ? (
              <div className="mt-8 flex justify-center">
                <Button disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
                  {isFetchingNextPage ? "Loading…" : "Show older"}
                </Button>
              </div>
            ) : null}
          </>
        ) : (
          <EmptyState title="Quiet so far." />
        )}
      </div>
    </>
  );
}
