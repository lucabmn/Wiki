import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { GroupsSettings } from "#/features/groups/groups-settings.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/settings/groups")({
  head: () => ({ meta: [{ title: pageTitle(m.settings_nav_groups()) }] }),
  component: GroupsSettings,
});
