import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { m } from "@octavo/i18n/messages";
import { buttonClass } from "@octavo/ui/button";
import { EmptyState } from "@octavo/ui/empty-state";
import { IconButton } from "@octavo/ui/icon-button";
import { toast } from "@octavo/ui/toast";
import { Star } from "@phosphor-icons/react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { PageTile, placeName } from "#/features/notes/marks.tsx";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";

export const favoritesQuery = orpc.me.favorites.queryOptions();

export function FavoritesScreen() {
  const queryClient = useQueryClient();
  const { data: favorites } = useSuspenseQuery(favoritesQuery);

  const remove = useMutation({
    mutationFn: (id: string) => client.page.setFavorite({ id, on: false }),
    onMutate: (id) => {
      const previous = queryClient.getQueryData(favoritesQuery.queryKey);
      queryClient.setQueryData(favoritesQuery.queryKey, (list) => list?.filter((p) => p.id !== id));
      return { previous };
    },
    onSuccess: () => toast.add({ title: m.favorites_toast_removed() }),
    onError: (error, _id, context) => {
      if (context?.previous) queryClient.setQueryData(favoritesQuery.queryKey, context.previous);
      toast.add({ title: m.favorites_toast_not_removed(), description: errorMessage(error), type: "error" });
    },
    onSettled: (_data, _error, id) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: favoritesQuery.queryKey }),
        queryClient.invalidateQueries({ queryKey: orpc.page.get.key({ input: { id } }) }),
      ]),
  });

  return (
    <>
      <TopBar crumbs={[{ label: m.nav_favorites() }]} />
      <div className="mx-auto w-full max-w-3xl px-5 pt-12 pb-20 md:px-10 md:pt-16">
        <h1 className="font-display text-3xl text-fg md:text-4xl">{m.nav_favorites()}</h1>
        {favorites.length ? (
          <>
            <ul className="mt-10 divide-y divide-line border-y border-line">
              {favorites.map((p) => (
                <li key={p.id} className="group flex items-center gap-1">
                  <Link
                    to="/pages/$pageId"
                    params={{ pageId: p.id }}
                    className="-ml-2 flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-3 transition-colors duration-(--dur-fast) hover:bg-hover"
                  >
                    <PageTile page={p} size={22} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-fg">
                        {p.title || m.common_untitled()}
                      </span>
                      <span className="block truncate text-xs text-muted">{placeName(p)}</span>
                    </span>
                    <span className="hidden shrink-0 text-xs text-subtle sm:block">
                      <ParaglideMessage
                        message={m.favorites_updated}
                        markup={{ time: () => <TimeAgo date={p.updatedAt} /> }}
                      />
                    </span>
                  </Link>
                  <IconButton
                    label={m.favorites_remove_named({ title: p.title || m.common_untitled() })}
                    onClick={() => remove.mutate(p.id)}
                  >
                    <Star size={16} weight="fill" className="text-mark-strong" />
                  </IconButton>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <EmptyState
            title={m.favorites_empty_title()}
            description={m.favorites_empty_description()}
            art={<Star size={56} weight="thin" aria-hidden className="text-line-strong" />}
            action={
              <Link to="/home" className={buttonClass("secondary")}>
                {m.favorites_back_home()}
              </Link>
            }
          />
        )}
      </div>
    </>
  );
}
