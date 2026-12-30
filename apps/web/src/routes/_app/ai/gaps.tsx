import { createFileRoute, redirect } from "@tanstack/react-router";

/** Moved; old links and bookmarks keep working. */
export const Route = createFileRoute("/_app/ai/gaps")({
  beforeLoad: () => {
    throw redirect({ to: "/ai/knowledge", replace: true });
  },
});
