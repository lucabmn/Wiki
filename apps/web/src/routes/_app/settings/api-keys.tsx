import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { ApiKeysSettings } from "#/features/api-keys/api-keys-settings.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/settings/api-keys")({
  head: () => ({ meta: [{ title: pageTitle(m.settings_nav_api_keys()) }] }),
  component: ApiKeysSettings,
});
