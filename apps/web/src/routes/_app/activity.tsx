import { createFileRoute } from "@tanstack/react-router";
import { ActivityScreen, activityQuery } from "#/features/activity/activity-screen.tsx";

export const Route = createFileRoute("/_app/activity")({
  loader: ({ context }) => context.queryClient.ensureInfiniteQueryData(activityQuery),
  head: () => ({ meta: [{ title: "Activity · Octavo" }] }),
  component: ActivityScreen,
});
