import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { SsoSettings } from "#/features/sso/sso-settings.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/settings/sso")({
  head: () => ({ meta: [{ title: pageTitle(m.common_sso()) }] }),
  component: SsoSettings,
});
