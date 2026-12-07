import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { treeInput } from "#/components/shell/page-actions.ts";
import { personalSpaceQuery } from "#/features/notes/notes-actions.ts";
import { NotesScreen } from "#/features/notes/notes-screen.tsx";
import { orpc } from "#/lib/orpc.ts";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/notes")({
  loader: async ({ context }) => {
    const space = await context.queryClient.ensureQueryData(personalSpaceQuery);
    await context.queryClient.ensureQueryData(
      orpc.page.tree.queryOptions({ input: treeInput(space.id, true) }),
    );
    return { spaceId: space.id };
  },
  head: () => ({ meta: [{ title: pageTitle(m.nav_notes()) }] }),
  component: NotesScreen,
});
