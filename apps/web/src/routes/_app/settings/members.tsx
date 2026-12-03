import { createFileRoute } from "@tanstack/react-router";
import { MembersSettings } from "#/features/members/members-settings.tsx";

export const Route = createFileRoute("/_app/settings/members")({
  head: () => ({ meta: [{ title: "Members · Octavo" }] }),
  component: MembersSettings,
});
