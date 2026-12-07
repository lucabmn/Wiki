import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { SpacesIndex } from "#/features/space/spaces-index.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/spaces/")({
  head: () => ({ meta: [{ title: pageTitle(m.nav_spaces()) }] }),
  component: SpacesIndex,
});
