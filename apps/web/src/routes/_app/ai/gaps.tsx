import { m } from "@octavo/i18n/messages";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { GapsScreen } from "#/features/ai/gaps-screen.tsx";
import { gapsQuery, overviewQuery } from "#/features/ai/queries.ts";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/ai/gaps")({
  loader: async ({ context: { queryClient } }) => {
    const { canManage } = await queryClient.ensureQueryData(overviewQuery);
    if (!canManage) throw redirect({ to: "/ai" });
    await queryClient.ensureQueryData(gapsQuery("open"));
  },
  head: () => ({ meta: [{ title: pageTitle(m.ai_tab_gaps(), m.nav_ai()) }] }),
  component: GapsScreen,
});
