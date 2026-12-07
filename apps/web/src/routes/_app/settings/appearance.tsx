import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { AppearanceSettings } from "#/features/settings/appearance-settings.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/settings/appearance")({
  head: () => ({ meta: [{ title: pageTitle(m.settings_nav_appearance()) }] }),
  component: AppearanceSettings,
});
