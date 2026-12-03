import { createFileRoute } from "@tanstack/react-router";
import { treeInput } from "#/components/shell/page-actions.ts";
import { NOTES_NAME } from "#/features/notes/marks.tsx";
import { personalSpaceQuery } from "#/features/notes/notes-actions.ts";
import { NotesScreen } from "#/features/notes/notes-screen.tsx";
import { orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/notes")({
  loader: async ({ context }) => {
    const space = await context.queryClient.ensureQueryData(personalSpaceQuery);
    await context.queryClient.ensureQueryData(
      orpc.page.tree.queryOptions({ input: treeInput(space.id, true) }),
    );
    return { spaceId: space.id };
  },
  head: () => ({ meta: [{ title: `${NOTES_NAME} · Octavo` }] }),
  component: NotesScreen,
});
