import { m } from "@octavo/i18n/messages";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { InboxScreen, inboxListQuery, proposalQuery } from "#/features/inbox/inbox-screen.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/inbox")({
  validateSearch: z.object({
    tab: z.enum(["done"]).optional().catch(undefined),
    id: z.string().max(64).optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => search,
  loader: async ({ context, deps }) => {
    const items = await context.queryClient.ensureQueryData(inboxListQuery(deps.tab ?? "waiting"));
    const id = deps.id ?? items[0]?.id;
    if (!id) return;
    try {
      await context.queryClient.ensureQueryData(proposalQuery(id));
    } catch (error) {
      // A link to a proposal that is not (or no longer) the caller's: show the Inbox instead.
      if (deps.id) throw redirect({ to: "/inbox", search: deps.tab ? { tab: deps.tab } : {}, replace: true });
      throw error;
    }
  },
  head: () => ({ meta: [{ title: pageTitle(m.nav_inbox()) }] }),
  component: function InboxRoute() {
    const { tab, id } = Route.useSearch();
    return <InboxScreen tab={tab ?? "waiting"} id={id} />;
  },
});
