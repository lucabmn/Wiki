import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { MembersSettings } from "#/features/members/members-settings.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/settings/members")({
  head: () => ({ meta: [{ title: pageTitle(m.settings_nav_members()) }] }),
  component: MembersSettings,
});
