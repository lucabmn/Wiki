import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { m } from "@octavo/i18n/messages";
import { Avatar } from "@octavo/ui/avatar";
import { Button, buttonClass } from "@octavo/ui/button";
import { Kbd } from "@octavo/ui/kbd";
import { SpaceTile } from "@octavo/ui/space-tile";
import { LockSimple, MagnifyingGlass, NotePencil } from "@phosphor-icons/react";
import { Tooltip } from "@octavo/ui/tooltip";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useEffect, useRef } from "react";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { SetupReminder } from "#/features/ai/setup.tsx";
import { PageTile, placeName } from "#/features/notes/marks.tsx";
import { newNoteKeys, useNewNote } from "#/features/notes/notes-actions.ts";
import { formText } from "#/lib/form.ts";
import { firstName, greeting } from "#/lib/format.ts";
import { orpc } from "#/lib/orpc.ts";
import { sessionQuery } from "#/lib/session.ts";

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-14">
      <div className="mb-2 flex items-baseline justify-between gap-4">
        <h2 className="text-sm font-medium text-muted">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const rowClass =
  "-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 transition-colors duration-(--dur-fast) hover:bg-hover";

const isTypingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

export function HomeScreen() {
  const navigate = useNavigate();
  const searchRef = useRef<HTMLInputElement>(null);
  const { data: session } = useSuspenseQuery(sessionQuery);
  const { data: workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions());
  const { data: allSpaces } = useSuspenseQuery(orpc.space.list.queryOptions());
  const spaces = allSpaces.filter((s) => s.kind === "standard");
  const newNote = useNewNote();
  const { data: recent } = useSuspenseQuery(orpc.me.recent.queryOptions({ input: { limit: 6 } }));
  const { data: updated } = useSuspenseQuery(orpc.page.recentlyUpdated.queryOptions({ input: { limit: 8 } }));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target))
        return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = formText(new FormData(event.currentTarget), "q").trim();
    void navigate({ href: q ? `/search?q=${encodeURIComponent(q)}` : "/search" });
  }

  return (
    <>
      <TopBar
        crumbs={[{ label: m.nav_home() }]}
        actions={
          <Tooltip content={newNoteKeys()}>
            <Button
              variant="ghost"
              size="sm"
              disabled={newNote.isPending}
              onClick={() => newNote.mutate(null)}
            >
              <NotePencil size={16} />
              {m.notes_new()}
            </Button>
          </Tooltip>
        }
      />
      <div className="mx-auto w-full max-w-3xl px-5 pt-14 pb-24 md:px-10 md:pt-20">
        <h1 className="font-display text-3xl text-fg">
          {m.home_greeting({ greeting: greeting(), name: firstName(session?.user.name ?? "") })}
        </h1>
        <form role="search" onSubmit={onSearch} className="group relative mt-7">
          <MagnifyingGlass
            size={20}
            className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-subtle group-focus-within:text-muted"
          />
          <input
            ref={searchRef}
            name="q"
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            placeholder={m.home_search_placeholder()}
            aria-label={m.home_search_aria()}
            aria-keyshortcuts="/"
            className="h-14 w-full rounded-lg border border-line bg-raised pr-14 pl-12 text-md text-fg shadow-[0_1px_0_var(--line)] transition-[border-color] duration-(--dur-fast) outline-none placeholder:text-subtle hover:border-line-strong focus-visible:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 [&::-webkit-search-cancel-button]:hidden"
          />
          <Kbd className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 group-focus-within:hidden">
            /
          </Kbd>
        </form>

        <SetupReminder />

        {recent.length ? (
          <Section title={m.home_recent_title()}>
            <ul>
              {recent.map((p) => (
                <li key={p.id}>
                  <Link to="/pages/$pageId" params={{ pageId: p.id }} className={rowClass}>
                    <PageTile page={p} size={22} />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">
                      {p.title || m.common_untitled()}
                    </span>
                    <span className="hidden shrink-0 truncate text-xs text-subtle sm:block">
                      <ParaglideMessage
                        message={m.home_recent_meta}
                        inputs={{ place: placeName(p) }}
                        markup={{ time: () => <TimeAgo date={p.viewedAt} /> }}
                      />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        <Section title={m.home_updated_title()}>
          {updated.length ? (
            <ul className="divide-y divide-line border-y border-line">
              {updated.map((p) => (
                <li key={p.id}>
                  <Link to="/pages/$pageId" params={{ pageId: p.id }} className={`${rowClass} py-3`}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-fg">
                        {p.title || m.common_untitled()}
                      </span>
                      <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted">
                        <PageTile page={p} size={14} />
                        <span className="shrink-0">{placeName(p)}</span>
                        {p.excerpt ? <span className="truncate text-subtle">— {p.excerpt}</span> : null}
                      </span>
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

        <Section
          title={m.nav_spaces()}
          action={
            <Link to="/spaces" className="rounded-sm text-xs text-subtle hover:text-fg">
              {m.home_spaces_all()}
            </Link>
          }
        >
          {spaces.length ? (
            <ul className="grid gap-2 sm:grid-cols-2">
              {spaces.map((s) => (
                <li key={s.id}>
                  <Link
                    to="/spaces/$spaceSlug"
                    params={{ spaceSlug: s.slug }}
                    className="flex items-center gap-3 rounded-lg border border-line p-3 transition-colors duration-(--dur-fast) hover:border-line-strong hover:bg-hover"
                  >
                    <SpaceTile color={s.color} icon={s.icon} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-sm font-medium text-fg">
                        <span className="truncate">{s.name}</span>
                        {s.defaultAccess === "none" ? (
                          <LockSimple
                            size={12}
                            aria-label={m.home_space_invited_only_aria()}
                            className="shrink-0 text-subtle"
                          />
                        ) : null}
                      </span>
                      <span className="block truncate text-xs text-muted">
                        {m.home_space_pages_count({ count: s.pageCount })}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="rounded-lg border border-dashed border-line-strong p-6 text-center">
              <p className="text-sm text-muted">{m.home_spaces_empty()}</p>
              {workspace.role === "viewer" ? null : (
                <Link to="/spaces" className={buttonClass("primary", "md", "mt-4")}>
                  {m.home_spaces_go()}
                </Link>
              )}
            </div>
          )}
        </Section>
      </div>
    </>
  );
}
