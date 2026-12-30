import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { PageScreen } from "#/features/page/page-screen.tsx";
import { pageKnowledgeQuery } from "#/features/ai/page-knowledge.tsx";
import { orNotFound, orpc } from "#/lib/orpc.ts";
import { pageTitle } from "#/lib/format.ts";

type PageSearch = { edit?: 1 };

export const Route = createFileRoute("/_app/pages/$pageId")({
  validateSearch: (search: Record<string, unknown>): PageSearch =>
    search.edit === 1 || search.edit === "1" || search.edit === true ? { edit: 1 } : {},
  loader: async ({ context, params }) => {
    const [page] = await Promise.all([
      orNotFound(
        context.queryClient.ensureQueryData(orpc.page.get.queryOptions({ input: { id: params.pageId } })),
      ),
      // With the page, so the meta line does not change a moment later.
      context.queryClient.ensureQueryData(pageKnowledgeQuery(params.pageId)).catch(() => undefined),
    ]);
    return { spaceId: page.spaceId, title: page.title };
  },
  head: ({ loaderData }) => ({ meta: [{ title: pageTitle(loaderData?.title || m.common_untitled()) }] }),
  component: function PageRoute() {
    const { pageId } = Route.useParams();
    const { edit } = Route.useSearch();
    // Keyed by page: editor state and autosave never carry over to another page.
    return <PageScreen key={pageId} id={pageId} edit={edit === 1} />;
  },
});
