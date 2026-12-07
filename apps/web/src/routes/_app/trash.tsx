import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { TrashScreen, trashQuery } from "#/features/trash/trash-screen.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/trash")({
  loader: ({ context }) => context.queryClient.ensureQueryData(trashQuery),
  head: () => ({ meta: [{ title: pageTitle(m.nav_trash()) }] }),
  component: TrashScreen,
});
