import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { IntegrationsSettings } from "#/features/integrations/integrations-settings.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/settings/integrations")({
  head: () => ({ meta: [{ title: pageTitle(m.settings_nav_integrations()) }] }),
  component: IntegrationsSettings,
});
