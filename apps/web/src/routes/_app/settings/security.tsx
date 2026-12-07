import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { SecuritySettings } from "#/features/security/security-settings.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/settings/security")({
  head: () => ({ meta: [{ title: pageTitle(m.common_security()) }] }),
  component: SecuritySettings,
});
