import { createFileRoute, redirect } from "@tanstack/react-router";
import { SpaceScreen } from "#/features/space/space-screen.tsx";
import { orNotFound, orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/spaces/$spaceSlug")({
  loader: async ({ context, params }) => {
    const space = await orNotFound(
      context.queryClient.ensureQueryData(
        orpc.space.get.queryOptions({ input: { idOrSlug: params.spaceSlug } }),
      ),
    );
    // The private area has its own screen.
    if (space.kind === "personal") throw redirect({ to: "/notes" });
    await context.queryClient.ensureQueryData(orpc.page.tree.queryOptions({ input: { spaceId: space.id } }));
    return { spaceId: space.id, title: space.name };
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.title ?? "Space"} · Octavo` }] }),
  component: function SpaceRoute() {
    const { spaceSlug } = Route.useParams();
    return <SpaceScreen slug={spaceSlug} />;
  },
});
