import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { Avatar } from "@octavo/ui/avatar";
import { Button } from "@octavo/ui/button";
import { EmptyState } from "@octavo/ui/empty-state";
import { SpaceTile } from "@octavo/ui/space-tile";
import { ChatCircle, CheckCircle, NotePencil, Plus, Trash } from "@phosphor-icons/react";
import { useSuspenseInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { PrivateTile } from "#/features/notes/marks.tsx";
import { dateTimeFormat } from "#/lib/format.ts";
import { orpc } from "#/lib/orpc.ts";

type ActivityEvent = AppOutputs["me"]["activity"][number];

const PAGE_SIZE = 40;

export const activityQuery = orpc.me.activity.infiniteOptions({
  input: (before: Date | undefined) => ({ limit: PAGE_SIZE, ...(before ? { before } : {}) }),
  initialPageParam: undefined,
  getNextPageParam: (last: ActivityEvent[]) => (last.length === PAGE_SIZE ? last.at(-1)?.at : undefined),
});

// One sentence per event, "{actor} created {page}"; the message marks where the name and the page go.
const EVENT = {
  created: { sentence: m.activity_event_created, icon: Plus },
  updated: { sentence: m.activity_event_updated, icon: NotePencil },
  published: { sentence: m.activity_event_published, icon: CheckCircle },
  commented: { sentence: m.activity_event_commented, icon: ChatCircle },
  trashed: { sentence: m.activity_event_trashed, icon: Trash },
} as const;

function dayLabel(date: Date, now = new Date()): string {
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((start(now) - start(date)) / 86_400_000);
  if (days === 0) return m.activity_day_today();
  if (days === 1) return m.activity_day_yesterday();
  return dateTimeFormat({ weekday: "long", month: "long", day: "numeric" }).format(date);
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
  const { sentence, icon: Icon } = EVENT[event.type];
  const title = event.page.title || m.common_untitled();
  // The server's stand-in for an author it no longer knows.
  const actor = event.actor.name === "Someone" ? m.activity_actor_someone() : event.actor.name;
  return (
    <li className="flex gap-3 py-3">
      <span className="relative mt-0.5 shrink-0">
        <Avatar name={actor} src={event.actor.image} size={28} />
        <span className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-pill border border-line bg-panel text-muted">
          <Icon size={10} weight="bold" />
        </span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-muted">
          <ParaglideMessage
            message={sentence}
            inputs={{ actor, title }}
            markup={{
              actor: ({ children }) => <span className="font-medium text-fg">{children}</span>,
              page: ({ children }) =>
                event.page.trashed ? (
                  <span className="text-fg">{children}</span>
                ) : (
                  <Link
                    to="/pages/$pageId"
                    params={{ pageId: event.page.id }}
                    className="font-medium text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg"
                  >
                    {children}
                  </Link>
                ),
            }}
          />
        </p>
        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-subtle">
          {event.page.private ? (
            <>
              <PrivateTile size={14} />
              <span>{m.nav_notes()}</span>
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
      <TopBar crumbs={[{ label: m.nav_activity() }]} />
      <div className="mx-auto w-full max-w-3xl px-5 pt-12 pb-20 md:px-10 md:pt-16">
        <h1 className="font-display text-3xl text-fg md:text-4xl">{m.nav_activity()}</h1>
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
                  {isFetchingNextPage ? m.common_loading() : m.activity_show_older()}
                </Button>
              </div>
            ) : null}
          </>
        ) : (
          <EmptyState title={m.activity_empty()} />
        )}
      </div>
    </>
  );
}
