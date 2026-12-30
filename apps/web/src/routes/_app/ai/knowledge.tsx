import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { KnowledgeScreen } from "#/features/ai/knowledge-screen.tsx";
import { attentionQuery, checkedQuery, uncheckedQuery } from "#/features/ai/queries.ts";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/ai/knowledge")({
  loader: ({ context: { queryClient } }) =>
    Promise.all([
      queryClient.ensureQueryData(attentionQuery),
      queryClient.ensureQueryData(checkedQuery),
      queryClient.ensureQueryData(uncheckedQuery),
    ]),
  head: () => ({ meta: [{ title: pageTitle(m.ai_tab_knowledge(), m.nav_ai()) }] }),
  component: KnowledgeScreen,
});
