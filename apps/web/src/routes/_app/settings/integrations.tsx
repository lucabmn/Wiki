import { createFileRoute } from "@tanstack/react-router";
import { IntegrationsSettings } from "#/features/integrations/integrations-settings.tsx";

export const Route = createFileRoute("/_app/settings/integrations")({
  head: () => ({ meta: [{ title: "Integrations · Octavo" }] }),
  component: IntegrationsSettings,
});
