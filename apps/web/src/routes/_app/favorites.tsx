import { createFileRoute } from "@tanstack/react-router";
import { FavoritesScreen, favoritesQuery } from "#/features/favorites/favorites-screen.tsx";

export const Route = createFileRoute("/_app/favorites")({
  loader: ({ context }) => context.queryClient.ensureQueryData(favoritesQuery),
  head: () => ({ meta: [{ title: "Favorites · Octavo" }] }),
  component: FavoritesScreen,
});
