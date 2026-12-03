import { createFileRoute } from "@tanstack/react-router";
import { SpacesIndex } from "#/features/space/spaces-index.tsx";

export const Route = createFileRoute("/_app/spaces/")({
  head: () => ({ meta: [{ title: "Spaces · Octavo" }] }),
  component: SpacesIndex,
});
