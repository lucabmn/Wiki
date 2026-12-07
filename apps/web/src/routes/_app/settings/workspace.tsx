import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceSettings } from "#/features/settings/workspace-settings.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/settings/workspace")({
  head: () => ({ meta: [{ title: pageTitle(m.settings_workspace_meta_title()) }] }),
  component: WorkspaceSettings,
});
