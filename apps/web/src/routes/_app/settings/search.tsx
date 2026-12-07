import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { SearchSettings } from "#/features/search/search-settings.tsx";
import { orpc } from "#/lib/orpc.ts";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/settings/search")({
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(orpc.search.status.queryOptions()),
      context.queryClient.ensureQueryData(orpc.workspace.get.queryOptions()),
    ]);
  },
  head: () => ({ meta: [{ title: pageTitle(m.settings_nav_search(), m.nav_settings()) }] }),
  component: SearchSettings,
});
