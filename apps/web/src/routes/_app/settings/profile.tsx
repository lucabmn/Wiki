import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { ProfileSettings } from "#/features/settings/profile-settings.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/settings/profile")({
  head: () => ({ meta: [{ title: pageTitle(m.settings_nav_profile()) }] }),
  component: ProfileSettings,
});
