import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { createIsomorphicFn } from "@tanstack/react-start";
import { ErrorScreen, NotFoundScreen } from "#/components/status-screens.tsx";
import { currentNonce } from "#/server/nonce.ts";
import { routeTree } from "./routeTree.gen.ts";

/** TanStack adds this nonce to its inline bootstrap scripts; the CSP header carries the same value. */
const getNonce = createIsomorphicFn()
  .server(() => currentNonce())
  .client(() => undefined);

export function getRouter() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false } },
  });
  const router = createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    scrollRestoration: true,
    // Cross-fade the content panel between routes (see app.css); skipped for same-path updates and reduced motion.
    defaultViewTransition: {
      types: ({ pathChanged }) =>
        pathChanged && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? ["route"] : false,
    },
    defaultNotFoundComponent: NotFoundScreen,
    defaultErrorComponent: ErrorScreen,
    ssr: { nonce: getNonce() },
  });
  setupRouterSsrQueryIntegration({ router, queryClient });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
