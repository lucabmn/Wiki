import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { memoriesQuery, memorySearchSchema, pinnedMemoriesQuery } from "#/features/notes/memory-params.ts";
import { MemoryScreen } from "#/features/notes/memory-screen.tsx";
import { memorySettingsQuery } from "#/features/notes/memory-settings.tsx";
import { pageTitle } from "#/lib/format.ts";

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
  head: () => ({ meta: [{ title: pageTitle(m.nav_memory()) }] }),
  component: function MemoryRoute() {
    return <MemoryScreen params={Route.useSearch()} />;
  },
});
