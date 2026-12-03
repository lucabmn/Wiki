import { createFileRoute } from "@tanstack/react-router";
import { HomeScreen } from "#/features/home/home-screen.tsx";
import { orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/home")({
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(orpc.me.recent.queryOptions({ input: { limit: 6 } })),
      context.queryClient.ensureQueryData(orpc.page.recentlyUpdated.queryOptions({ input: { limit: 8 } })),
    ]);
  },
  head: () => ({ meta: [{ title: "Home · Octavo" }] }),
  component: HomeScreen,
});
