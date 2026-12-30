import { createFileRoute, redirect } from "@tanstack/react-router";

/** Moved; old links and bookmarks keep working. */
export const Route = createFileRoute("/_app/settings/integrations")({
  beforeLoad: () => {
    throw redirect({ to: "/ai/access", replace: true });
  },
});
