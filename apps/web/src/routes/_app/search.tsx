import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { SearchScreen } from "#/features/search/search-screen.tsx";
import { MIN_QUERY, searchQueryOptions, validateSearchParams } from "#/features/search/search-params.ts";
import { orpc } from "#/lib/orpc.ts";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/search")({
  validateSearch: validateSearchParams,
  loaderDeps: ({ search }) => search,
  loader: async ({ context, deps }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(orpc.space.list.queryOptions()),
      (deps.q?.trim().length ?? 0) >= MIN_QUERY
        ? context.queryClient.ensureQueryData(searchQueryOptions(deps))
        : Promise.resolve(),
    ]);
  },
  head: ({ match }) => ({
    meta: [{ title: match.search.q ? pageTitle(match.search.q, m.nav_search()) : pageTitle(m.nav_search()) }],
  }),
  component: function SearchRoute() {
    return <SearchScreen params={Route.useSearch()} />;
  },
});
