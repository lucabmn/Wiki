import { createFileRoute } from "@tanstack/react-router";
import { SecuritySettings } from "#/features/security/security-settings.tsx";

export const Route = createFileRoute("/_app/settings/security")({
  head: () => ({ meta: [{ title: "Security · Octavo" }] }),
  component: SecuritySettings,
});
