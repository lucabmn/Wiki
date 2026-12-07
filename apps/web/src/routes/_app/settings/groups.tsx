import { createFileRoute } from "@tanstack/react-router";
import { GroupsSettings } from "#/features/groups/groups-settings.tsx";

export const Route = createFileRoute("/_app/settings/groups")({
  head: () => ({ meta: [{ title: "Groups · Octavo" }] }),
  component: GroupsSettings,
});
