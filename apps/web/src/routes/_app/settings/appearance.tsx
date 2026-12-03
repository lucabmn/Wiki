import { createFileRoute } from "@tanstack/react-router";
import { AppearanceSettings } from "#/features/settings/appearance-settings.tsx";

export const Route = createFileRoute("/_app/settings/appearance")({
  head: () => ({ meta: [{ title: "Appearance · Octavo" }] }),
  component: AppearanceSettings,
});
