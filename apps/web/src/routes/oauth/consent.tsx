import { m } from "@octavo/i18n/messages";
import { createFileRoute, redirect, useLocation } from "@tanstack/react-router";
import { ConsentScreen } from "#/features/integrations/consent-screen.tsx";
import { pageTitle } from "#/lib/format.ts";
import { sessionQuery } from "#/lib/session.ts";

/**
 * Better Auth sends people here (with a signed query) when an MCP client asks for access.
 * The query must reach the consent request untouched, so it is read raw instead of validated.
 */
export const Route = createFileRoute("/oauth/consent")({
  beforeLoad: async ({ context, location }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (!session) throw redirect({ to: "/login", search: { redirect: location.href } });
    return { session };
  },
  head: () => ({ meta: [{ title: pageTitle(m.auth_consent_meta_title()) }] }),
  component: ConsentRoute,
});

function ConsentRoute() {
  const { session } = Route.useRouteContext();
  const searchStr = useLocation({ select: (l) => l.searchStr });
  return <ConsentScreen query={new URLSearchParams(searchStr)} session={session} />;
}
