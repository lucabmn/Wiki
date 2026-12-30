import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { ConnectScreen } from "#/features/ai/connect-screen.tsx";
import { pageTitle } from "#/lib/format.ts";
import { orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/ai/")({
  loader: ({ context }) => context.queryClient.ensureQueryData(orpc.integration.status.queryOptions()),
  head: () => ({ meta: [{ title: pageTitle(m.nav_ai()) }] }),
  component: ConnectScreen,
});
