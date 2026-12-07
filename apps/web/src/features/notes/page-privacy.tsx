import { useQuery } from "@tanstack/react-query";
import { orpc } from "#/lib/orpc.ts";
import { sessionQuery } from "#/lib/session.ts";
import { AiMark, PageMark } from "./marks.tsx";

/**
 * For the page meta line: "Only you" (or "AI memory") on private pages and "Written by Claude" when an AI
 * client wrote it (kept after people edit it). Renders nothing for a shared page written in the app.
 * Mount with `<PagePrivacy pageId={id} />`.
 */
export function PagePrivacy({ pageId }: { pageId: string }) {
  const { data: page } = useQuery(orpc.page.get.queryOptions({ input: { id: pageId } }));
  const { data: session } = useQuery(sessionQuery);
  if (!page) return null;
  const editedBy = page.updatedByUser;
  // No name when the viewer made the last change: the mark then says "edited by you".
  const editor = !editedBy || editedBy.id === session?.user.id ? undefined : editedBy.name;
  return (
    <>
      <PageMark isPrivate={page.isPrivate} isMemory={page.isMemory} label size={13} />
      <AiMark item={page} editor={editor} className="text-sm" />
    </>
  );
}
