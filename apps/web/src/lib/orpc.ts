import { type AppClient, router } from "@octavo/api";
import { createORPCClient, ORPCError } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createRouterClient } from "@orpc/server";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { notFound } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { apiContext } from "#/server/api-context.ts";

/**
 * SSR calls the router in-process with the incoming request's cookies; the browser goes over /api/rpc.
 * The Start compiler strips the server branch (and its imports) from the client bundle.
 */
const getClient = createIsomorphicFn()
  .server((): AppClient =>
    createRouterClient(router, { context: () => apiContext(new Headers(getRequestHeaders())) }),
  )
  .client((): AppClient => createORPCClient(new RPCLink({ url: `${window.location.origin}/api/rpc` })));

export const client: AppClient = getClient();
export const orpc = createTanstackQueryUtils(client);

/** Loader helper: an API "not found" (or no access, which looks the same) renders the not-found screen. */
export async function orNotFound<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof ORPCError && error.code === "NOT_FOUND") throw notFound();
    throw error;
  }
}
