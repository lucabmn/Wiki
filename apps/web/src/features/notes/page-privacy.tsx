import { useQuery } from "@tanstack/react-query";
import { orpc } from "#/lib/orpc.ts";
import { PageMark, ViaMark } from "./marks.tsx";

/**
 * For the page meta line: "Only you" (or "AI memory") on private pages and "via Claude" when an AI client
 * last changed the page. Renders nothing for a shared page written in the app.
 * Mount with `<PagePrivacy pageId={id} />`.
 */
export function PagePrivacy({ pageId }: { pageId: string }) {
  const { data: page } = useQuery(orpc.page.get.queryOptions({ input: { id: pageId } }));
  if (!page) return null;
  return (
    <>
      <PageMark isPrivate={page.isPrivate} isMemory={page.isMemory} label size={13} />
      <ViaMark via={page.updatedVia} />
    </>
  );
}
