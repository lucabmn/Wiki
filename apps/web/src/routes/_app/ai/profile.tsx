import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { ProfileScreen } from "#/features/ai/profile-screen.tsx";
import { profileQuery } from "#/features/ai/queries.ts";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/ai/profile")({
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(profileQuery),
  head: () => ({ meta: [{ title: pageTitle(m.ai_tab_profile(), m.nav_ai()) }] }),
  component: ProfileScreen,
});
