import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { m } from "@octavo/i18n/messages";
import { Avatar } from "@octavo/ui/avatar";
import { Button } from "@octavo/ui/button";
import { NotePencil } from "@phosphor-icons/react";
import { Tooltip } from "@octavo/ui/tooltip";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";
import { Screen } from "#/components/shell/screen.tsx";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { SetupReminder } from "#/features/ai/setup.tsx";
import { PageTile, placeName } from "#/features/notes/marks.tsx";
import { newNoteKeys, useNewNote } from "#/features/notes/notes-actions.ts";
import { ToRead } from "#/features/read-requests/to-read.tsx";
import { MyTasks } from "#/features/tasks/my-tasks.tsx";
import { firstName, greeting } from "#/lib/format.ts";
import { orpc } from "#/lib/orpc.ts";
import { sessionQuery } from "#/lib/session.ts";
import { NewPageMenu } from "./new-page-menu.tsx";

export const recentQuery = orpc.me.recent.queryOptions({ input: { limit: 4 } });
export const updatedQuery = orpc.page.recentlyUpdated.queryOptions({ input: { limit: 6 } });

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mt-12">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 id={id} className="text-md font-semibold text-fg">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** What the person has to do, where they left off, and what changed. */
export function HomeScreen() {
  const { data: session } = useSuspenseQuery(sessionQuery);
  const { data: recent } = useSuspenseQuery(recentQuery);
  const { data: updated } = useSuspenseQuery(updatedQuery);
  const newNote = useNewNote();

  return (
    <Screen
      title={m.home_greeting({ greeting: greeting(), name: firstName(session?.user.name ?? "") })}
      barTitle={m.nav_home()}
      action={
        <>
          <Tooltip content={newNoteKeys()}>
            <Button disabled={newNote.isPending} onClick={() => newNote.mutate(null)}>
              <NotePencil size={16} />
              {m.notes_new()}
            </Button>
          </Tooltip>
          <NewPageMenu />
        </>
      }
    >
      <SetupReminder />
      <ToRead />
      <MyTasks />

      {recent.length ? (
        <Section title={m.home_recent_title()}>
          <ul className="grid gap-2 sm:grid-cols-2">
            {recent.map((p) => (
              <li key={p.id}>
                <Link
                  to="/pages/$pageId"
                  params={{ pageId: p.id }}
                  className="flex h-full items-center gap-3 rounded-lg border border-line p-3 transition-colors duration-(--dur-fast) hover:border-line-strong hover:bg-hover"
                >
                  <PageTile page={p} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-fg">
                      {p.title || m.common_untitled()}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-subtle">
                      <ParaglideMessage
                        message={m.home_recent_meta}
                        inputs={{ place: placeName(p) }}
                        markup={{ time: () => <TimeAgo date={p.viewedAt} /> }}
                      />
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section
        title={m.home_updated_title()}
        action={
          <Link to="/activity" className="rounded-sm text-sm text-muted hover:text-fg">
            {m.home_updated_all()}
          </Link>
        }
      >
        {updated.length ? (
          <ul className="divide-y divide-line border-y border-line">
            {updated.map((p) => (
              <li key={p.id}>
                <Link
                  to="/pages/$pageId"
                  params={{ pageId: p.id }}
                  className="-mx-2 flex items-center gap-3 rounded-md px-2 py-3 transition-colors duration-(--dur-fast) hover:bg-hover"
                >
                  <PageTile page={p} size={22} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-fg">
                      {p.title || m.common_untitled()}
                    </span>
                    {p.excerpt ? (
                      <span className="mt-0.5 block truncate text-xs text-subtle">{p.excerpt}</span>
                    ) : null}
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-xs text-subtle">
                    {p.updatedByName ? (
                      <>
                        <Avatar name={p.updatedByName} size={20} />
                        <span className="hidden sm:inline">{firstName(p.updatedByName)}</span>
                      </>
                    ) : null}
                    <TimeAgo date={p.updatedAt} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{m.home_updated_empty()}</p>
        )}
      </Section>
    </Screen>
  );
}
