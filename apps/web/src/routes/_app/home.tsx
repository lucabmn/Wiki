import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { HomeScreen, recentQuery, updatedQuery } from "#/features/home/home-screen.tsx";
import { toReadQuery } from "#/features/read-requests/queries.ts";
import { taskListQuery } from "#/features/tasks/queries.ts";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/home")({
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(recentQuery),
      context.queryClient.ensureQueryData(updatedQuery),
      context.queryClient.ensureQueryData(toReadQuery),
      context.queryClient.ensureQueryData(taskListQuery("mine")),
    ]);
  },
  head: () => ({ meta: [{ title: pageTitle(m.nav_home()) }] }),
  component: HomeScreen,
});
