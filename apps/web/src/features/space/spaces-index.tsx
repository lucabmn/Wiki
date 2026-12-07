import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { EmptyState } from "@octavo/ui/empty-state";
import { SpaceTile } from "@octavo/ui/space-tile";
import { LockSimple, Plus } from "@phosphor-icons/react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { orpc } from "#/lib/orpc.ts";
import { SpaceDialog } from "./space-dialog.tsx";

export function SpacesIndex() {
  const { data: all } = useSuspenseQuery(orpc.space.list.queryOptions());
  const spaces = all.filter((s) => s.kind === "standard");
  const { data: workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions());
  const [creating, setCreating] = useState(false);
  const canCreate = workspace.role !== "viewer";
  const create = canCreate ? (
    <Button variant="primary" onClick={() => setCreating(true)}>
      <Plus size={16} />
      {m.space_create()}
    </Button>
  ) : null;

  return (
    <>
      <TopBar crumbs={[{ label: m.nav_spaces() }]} />
      <div className="mx-auto w-full max-w-3xl px-5 pt-12 pb-20 md:px-10 md:pt-16">
        <header className="flex items-end justify-between gap-4">
          <h1 className="font-display text-3xl text-fg md:text-4xl">{m.nav_spaces()}</h1>
          {spaces.length ? create : null}
        </header>
        {spaces.length ? (
          <ul className="mt-10 divide-y divide-line border-y border-line">
            {spaces.map((s) => (
              <li key={s.id}>
                <Link
                  to="/spaces/$spaceSlug"
                  params={{ spaceSlug: s.slug }}
                  className="-mx-2 flex items-center gap-4 rounded-md px-2 py-3.5 transition-colors duration-(--dur-fast) hover:bg-hover"
                >
                  <SpaceTile color={s.color} icon={s.icon} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-sm font-medium text-fg">
                      <span className="truncate">{s.name}</span>
                      {s.defaultAccess === "none" ? (
                        <LockSimple
                          size={12}
                          aria-label={m.space_invited_only()}
                          className="shrink-0 text-subtle"
                        />
                      ) : null}
                    </span>
                    {s.description ? (
                      <span className="mt-0.5 line-clamp-1 block text-sm text-muted">{s.description}</span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-xs text-subtle">
                    {m.space_pages_count({ count: s.pageCount })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title={m.space_index_empty()} action={create} />
        )}
      </div>
      {creating ? <SpaceDialog open onOpenChange={setCreating} /> : null}
    </>
  );
}
