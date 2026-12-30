import { m } from "@octavo/i18n/messages";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { PageTile } from "#/features/notes/marks.tsx";
import { orpc } from "#/lib/orpc.ts";

/** More than this fills the sidebar; the rest is one click away on the favourites screen. */
const SHOWN = 6;

/** The person's favourite pages, directly in the sidebar; nothing while there are none. */
export function FavoritesSection() {
  const headingId = useId();
  const { data } = useQuery({ ...orpc.me.favorites.queryOptions(), staleTime: 60_000 });
  if (!data?.length) return null;
  return (
    <section aria-labelledby={headingId} className="flex flex-col">
      <div className="flex h-7 items-center pl-2">
        <Link
          to="/favorites"
          id={headingId}
          className="rounded-sm text-xs font-medium text-subtle hover:text-fg data-[status=active]:text-fg"
        >
          {m.nav_favorites()}
        </Link>
      </div>
      <ul className="flex flex-col gap-px">
        {data.slice(0, SHOWN).map((page) => (
          <li key={page.id}>
            <Link
              to="/pages/$pageId"
              params={{ pageId: page.id }}
              className="relative flex h-[30px] items-center gap-2 rounded-md pr-2 pl-1.5 text-[13px] text-muted hover:bg-hover hover:text-fg data-[status=active]:bg-active data-[status=active]:font-medium data-[status=active]:text-fg"
            >
              <PageTile page={page} size={18} />
              <span className="truncate">{page.title || m.common_untitled()}</span>
            </Link>
          </li>
        ))}
        {data.length > SHOWN ? (
          <li>
            <Link
              to="/favorites"
              className="flex h-7 items-center rounded-md pl-8 text-xs text-subtle hover:bg-hover hover:text-fg"
            >
              {m.favorites_more({ count: data.length - SHOWN })}
            </Link>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
