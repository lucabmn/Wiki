import { createFileRoute } from "@tanstack/react-router";
import { ApiKeysSettings } from "#/features/api-keys/api-keys-settings.tsx";

export const Route = createFileRoute("/_app/settings/api-keys")({
  head: () => ({ meta: [{ title: "API keys · Octavo" }] }),
  component: ApiKeysSettings,
});
