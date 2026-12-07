import { createFileRoute } from "@tanstack/react-router";
import { MEMORY_NAME } from "#/features/notes/marks.tsx";
import { memoriesQuery, memorySearchSchema, pinnedMemoriesQuery } from "#/features/notes/memory-params.ts";
import { MemoryScreen } from "#/features/notes/memory-screen.tsx";
import { memorySettingsQuery } from "#/features/notes/memory-settings.tsx";

export const Route = createFileRoute("/_app/memory")({
  validateSearch: memorySearchSchema,
  loaderDeps: ({ search }) => search,
  loader: async ({ context, deps, cause }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(memorySettingsQuery),
      // The pinned group renders with the list, so it does not appear a moment later.
      cause === "stay" || deps.show
        ? undefined
        : context.queryClient.ensureQueryData(pinnedMemoriesQuery(deps)).catch(() => undefined),
      // Arriving: render with the list. Filtering in place: the screen keeps the old list until the new one is in.
      cause === "stay"
        ? undefined
        : context.queryClient.ensureInfiniteQueryData(memoriesQuery(deps)).catch(() => undefined),
    ]);
  },
  head: () => ({ meta: [{ title: `${MEMORY_NAME} · Octavo` }] }),
  component: function MemoryRoute() {
    return <MemoryScreen params={Route.useSearch()} />;
  },
});
