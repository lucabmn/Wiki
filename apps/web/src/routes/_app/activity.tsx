import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { ActivityScreen, activityQuery } from "#/features/activity/activity-screen.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/activity")({
  loader: ({ context }) => context.queryClient.ensureInfiniteQueryData(activityQuery),
  head: () => ({ meta: [{ title: pageTitle(m.nav_activity()) }] }),
  component: ActivityScreen,
});
