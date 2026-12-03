import { mcpOAuthEnabled, mcpResource } from "@octavo/auth";
import { metadataResponse } from "@better-auth/oauth-provider";
import { createFileRoute } from "@tanstack/react-router";
import { getServerContext } from "#/server/context.ts";
import { withCors } from "#/server/mcp-endpoint.ts";

const ISSUER_PATH = "/api/auth";

/** RFC 8414 / OIDC discovery for the authorization server; Better Auth serves these only in-process. */
async function authorizationServerMetadata(kind: "oauth" | "openid", request: Request) {
  const { auth } = await getServerContext();
  return kind === "oauth"
    ? auth.api.getOAuthServerConfig({ request, asResponse: false })
    : auth.api.getOpenIdConfig({ request, asResponse: false });
}

/** RFC 9728 protected resource metadata for `/mcp`. */
async function protectedResourceMetadata(request: Request) {
  const { issuer } = (await authorizationServerMetadata("oauth", request)) as { issuer: string };
  return {
    resource: mcpResource(),
    authorization_servers: [issuer],
    bearer_methods_supported: ["header"],
    scopes_supported: ["wiki:read", "wiki:write", "notes"],
    resource_name: "Octavo",
  };
}

async function handle({ request }: { request: Request }) {
  if (request.method === "OPTIONS") return withCors(new Response(null, { status: 204 }));
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  if (!mcpOAuthEnabled()) return withCors(Response.json({ error: "not_found" }, { status: 404 }));
  let body: unknown;
  if (
    path === "/.well-known/oauth-protected-resource" ||
    path === "/.well-known/oauth-protected-resource/mcp"
  ) {
    body = await protectedResourceMetadata(request);
  } else if (
    path === "/.well-known/oauth-authorization-server" ||
    path === `/.well-known/oauth-authorization-server${ISSUER_PATH}`
  ) {
    body = await authorizationServerMetadata("oauth", request);
  } else if (
    path === "/.well-known/openid-configuration" ||
    path === `/.well-known/openid-configuration${ISSUER_PATH}`
  ) {
    body = await authorizationServerMetadata("openid", request);
  } else {
    return withCors(Response.json({ error: "not_found" }, { status: 404 }));
  }
  return withCors(metadataResponse(body));
}

export const Route = createFileRoute("/.well-known/$")({
  server: { handlers: { GET: handle, OPTIONS: handle } },
});
