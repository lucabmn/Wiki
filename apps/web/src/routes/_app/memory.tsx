import { createFileRoute } from "@tanstack/react-router";
import { MEMORY_NAME } from "#/features/notes/marks.tsx";
import { MemoryScreen } from "#/features/notes/memory-screen.tsx";
import { memorySettingsQuery } from "#/features/notes/memory-settings.tsx";

export const Route = createFileRoute("/_app/memory")({
  loader: async ({ context }) => {
    await context.queryClient.ensureQueryData(memorySettingsQuery);
  },
  head: () => ({ meta: [{ title: `${MEMORY_NAME} · Octavo` }] }),
  component: MemoryScreen,
});
