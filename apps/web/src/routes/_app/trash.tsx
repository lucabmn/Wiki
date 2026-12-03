import { createFileRoute } from "@tanstack/react-router";
import { TrashScreen, trashQuery } from "#/features/trash/trash-screen.tsx";

export const Route = createFileRoute("/_app/trash")({
  loader: ({ context }) => context.queryClient.ensureQueryData(trashQuery),
  head: () => ({ meta: [{ title: "Trash · Octavo" }] }),
  component: TrashScreen,
});
