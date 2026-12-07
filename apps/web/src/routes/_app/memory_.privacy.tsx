import { createFileRoute } from "@tanstack/react-router";
import { MEMORY_PRIVACY_NAME } from "#/features/notes/marks.tsx";
import { MemoryPrivacyScreen } from "#/features/notes/memory-privacy.tsx";
import { memorySettingsQuery } from "#/features/notes/memory-settings.tsx";

export const Route = createFileRoute("/_app/memory_/privacy")({
  loader: ({ context }) => context.queryClient.ensureQueryData(memorySettingsQuery),
  head: () => ({ meta: [{ title: `${MEMORY_PRIVACY_NAME} · AI memory · Octavo` }] }),
  component: MemoryPrivacyScreen,
});
