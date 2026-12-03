import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceSettings } from "#/features/settings/workspace-settings.tsx";

export const Route = createFileRoute("/_app/settings/workspace")({
  head: () => ({ meta: [{ title: "Workspace settings · Octavo" }] }),
  component: WorkspaceSettings,
});
