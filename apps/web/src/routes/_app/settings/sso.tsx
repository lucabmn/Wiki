import { createFileRoute } from "@tanstack/react-router";
import { SsoSettings } from "#/features/sso/sso-settings.tsx";

export const Route = createFileRoute("/_app/settings/sso")({
  head: () => ({ meta: [{ title: "Single sign-on · Octavo" }] }),
  component: SsoSettings,
});
