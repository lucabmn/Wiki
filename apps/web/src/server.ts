import { env } from "@octavo/env";
import handler, { createServerEntry } from "@tanstack/react-start/server-entry";
import { getServerContext } from "./server/context.ts";
import { withLocale } from "./server/locale.ts";
import { runWithNonce } from "./server/nonce.ts";
import { limitApiRequest } from "./server/rate-limit.ts";
import { applySecurityHeaders, originRejected, withClientIp } from "./server/security.ts";

// Production: validate configuration, open the database and run migrations when the process starts,
// so a bad deployment exits with a clear message instead of failing on its first request.
if (env.isProduction) {
  getServerContext().catch((error: unknown) => {
    console.error("[octavo] startup failed:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

type WaitUntil = (promise: Promise<unknown>) => void;
const VERCEL_CONTEXT = Symbol.for("@vercel/request-context");

/** The platform's hook to keep a function instance alive after it has answered, when there is one. */
function waitUntilOf(request: Request): WaitUntil | undefined {
  const own = (request as Request & { waitUntil?: WaitUntil }).waitUntil;
  if (own) return (promise) => own.call(request, promise);
  const context = (globalThis as Record<symbol, { get?: () => { waitUntil?: WaitUntil } | undefined }>)[
    VERCEL_CONTEXT
  ]?.get?.();
  return context?.waitUntil ? (promise) => context.waitUntil?.(promise) : undefined;
}

export default createServerEntry({
  async fetch(incoming) {
    const { search, jobs } = await getServerContext();
    const path = new URL(incoming.url).pathname;
    if (originRejected(incoming)) {
      return applySecurityHeaders(new Response("Cross-origin request rejected.", { status: 403 }), "", path);
    }
    const request = withClientIp(incoming);
    const limited = await limitApiRequest(request, path);
    if (limited) return applySecurityHeaders(limited, "", path);
    const nonce = crypto.randomUUID().replace(/-/g, "");
    const response = await withLocale(request, () => runWithNonce(nonce, () => handler.fetch(request)));
    // A function instance may be frozen once it has answered: keep it alive until what this request
    // saved is in the search index. A long-running server does that in its worker loop anyway.
    if (env.isServerless && incoming.method !== "GET" && incoming.method !== "HEAD") {
      waitUntilOf(incoming)?.(search.drain());
    }
    // Same for jobs this request queued (e.g. webhook deliveries); /api/cron picks up the rest.
    if (env.isServerless) waitUntilOf(incoming)?.(jobs.drainIfQueued());
    return applySecurityHeaders(response, nonce, path);
  },
});
