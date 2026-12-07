import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { FavoritesScreen, favoritesQuery } from "#/features/favorites/favorites-screen.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/favorites")({
  loader: ({ context }) => context.queryClient.ensureQueryData(favoritesQuery),
  head: () => ({ meta: [{ title: pageTitle(m.nav_favorites()) }] }),
  component: FavoritesScreen,
});
