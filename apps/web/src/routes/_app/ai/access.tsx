import { m } from "@octavo/i18n/messages";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { overviewQuery } from "#/features/ai/queries.ts";
import { AiAccessScreen } from "#/features/integrations/integrations-settings.tsx";
import { pageTitle } from "#/lib/format.ts";
import { orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/ai/access")({
  loader: async ({ context: { queryClient } }) => {
    const { canManage } = await queryClient.ensureQueryData(overviewQuery);
    if (!canManage) throw redirect({ to: "/ai" });
    await Promise.all([
      queryClient.ensureQueryData(orpc.integration.status.queryOptions()),
      queryClient.ensureQueryData(orpc.workspace.get.queryOptions()),
    ]);
  },
  head: () => ({ meta: [{ title: pageTitle(m.ai_tab_access(), m.nav_ai()) }] }),
  component: AiAccessScreen,
});
