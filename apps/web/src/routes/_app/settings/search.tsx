import { createFileRoute } from "@tanstack/react-router";
import { SearchSettings } from "#/features/search/search-settings.tsx";
import { orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/settings/search")({
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(orpc.search.status.queryOptions()),
      context.queryClient.ensureQueryData(orpc.workspace.get.queryOptions()),
    ]);
  },
  head: () => ({ meta: [{ title: "Search index · Settings · Octavo" }] }),
  component: SearchSettings,
});
