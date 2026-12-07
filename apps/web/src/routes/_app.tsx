import { createFileRoute, redirect } from "@tanstack/react-router";
import { AppShell } from "#/components/shell/app-shell.tsx";
import { getSidebarCollapsed } from "#/components/shell/shell-prefs.ts";
import { personalSpaceQuery } from "#/features/notes/notes-actions.ts";
import { adoptAccountLocale } from "#/lib/locale.ts";
import { orpc } from "#/lib/orpc.ts";
import { sessionQuery } from "#/lib/session.ts";

/** Everything behind sign-in renders inside the inset-window shell. */
export const Route = createFileRoute("/_app")({
  beforeLoad: async ({ context, location }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (!session) throw redirect({ to: "/login", search: { redirect: location.href } });
    await adoptAccountLocale(session.user.locale);
    return { session, sidebarCollapsed: getSidebarCollapsed() };
  },
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(orpc.workspace.get.queryOptions()),
      context.queryClient.ensureQueryData(orpc.space.list.queryOptions()),
      // The sidebar shows the private area right away; a failure here only leaves it empty.
      context.queryClient.ensureQueryData(personalSpaceQuery).catch(() => undefined),
    ]);
  },
  component: function AppRoute() {
    const { sidebarCollapsed } = Route.useRouteContext();
    return <AppShell initialCollapsed={sidebarCollapsed} />;
  },
});
