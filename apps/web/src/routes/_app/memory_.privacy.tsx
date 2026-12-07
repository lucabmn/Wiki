import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { MemoryPrivacyScreen } from "#/features/notes/memory-privacy.tsx";
import { memorySettingsQuery } from "#/features/notes/memory-settings.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/memory_/privacy")({
  loader: ({ context }) => context.queryClient.ensureQueryData(memorySettingsQuery),
  head: () => ({ meta: [{ title: pageTitle(m.nav_memory_privacy(), m.nav_memory()) }] }),
  component: MemoryPrivacyScreen,
});
