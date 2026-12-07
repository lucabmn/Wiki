import { requestMeta } from "@octavo/api";
import { API_KEY_PREFIX, mcpOAuthEnabled, mcpResource, requireMcpAuth, WORKSPACE_CLAIM } from "@octavo/auth";
import type { RequestMeta } from "@octavo/core/audit";
import { activeOAuthGrant } from "@octavo/core/integrations";
import { type Principal, principalFromApiKey, principalFromOAuth } from "@octavo/core/principal";
import { createMcpHandler, createOctavoMcpServer } from "@octavo/mcp";
import { env } from "@octavo/env";
import { getServerContext } from "./context.ts";
import { rateLimit, tooManyRequests } from "./rate-limit.ts";

const MCP_SCOPES = ["wiki:read", "wiki:write", "notes"] as const;
const appOrigin = new URL(env.APP_URL).origin;
const metadataUrl = `${appOrigin}/.well-known/oauth-protected-resource/mcp`;

type Caller = { principal: Principal; meta: RequestMeta; clientId?: string; credential: string };

/** CORS for browser-based MCP clients. Credentials are never cookies here, so any origin may call. */
export const MCP_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id, Mcp-Method, Mcp-Name, Last-Event-ID, X-API-Key",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Max-Age": "86400",
} as const;

export function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(MCP_CORS_HEADERS)) headers.set(name, value);
  // Spell out status: the server runtime's Response does not copy it from a Response used as init.
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/**
 * DNS-rebinding guard required by the MCP transport spec. Every request must also carry a bearer
 * credential, so the guard only has to keep plain-HTTP pages on foreign hosts out.
 */
function originAllowed(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin || origin === appOrigin) return true;
  try {
    const { protocol, hostname } = new URL(origin);
    return protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  } catch {
    return false;
  }
}

function jsonRpcError(status: number, message: string, headers: Record<string, string> = {}): Response {
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32000, message }, id: null },
    { status, headers: { ...headers } },
  );
}

function unauthorized(description: string): Response {
  const challenge = mcpOAuthEnabled()
    ? `Bearer error="invalid_token", error_description="${description}", resource_metadata="${metadataUrl}", scope="${MCP_SCOPES.join(" ")}"`
    : `Bearer error="invalid_token", error_description="${description}"`;
  return jsonRpcError(401, description, { "WWW-Authenticate": challenge });
}

function bearer(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  if (/^bearer\s+/i.test(header)) return header.replace(/^bearer\s+/i, "").trim();
  return request.headers.get("x-api-key")?.trim() || null;
}

const mcpHandler = createMcpHandler(
  async ({ authInfo }) => {
    const caller = authInfo?.extra?.caller as Caller | undefined;
    if (!caller) throw new Error("MCP request reached the server without a verified caller");
    const { db } = await getServerContext();
    return createOctavoMcpServer({
      db,
      principal: caller.principal,
      baseUrl: env.APP_URL,
      meta: caller.meta,
      ...(caller.clientId ? { clientId: caller.clientId } : {}),
    });
  },
  { onerror: (error) => console.error("[mcp]", error) },
);

async function serve(request: Request, caller: Caller, token: string): Promise<Response> {
  const limit = rateLimit(`mcp:cred:${caller.credential}`, { limit: 120, windowMs: 60_000 });
  if (!limit.allowed) return tooManyRequests(limit);
  return mcpHandler.fetch(request, {
    authInfo: {
      token,
      clientId: caller.clientId ?? caller.credential,
      scopes: [...caller.principal.scopes],
      extra: { caller },
    },
  });
}

async function serveApiKey(request: Request, key: string, meta: RequestMeta): Promise<Response> {
  const { db, auth } = await getServerContext();
  const result = await auth.api.verifyApiKey({ body: { key } }).catch(() => null);
  if (!result?.valid || !result.key) return unauthorized("The API key is invalid, expired or revoked.");
  let principal: Principal;
  try {
    principal = await principalFromApiKey(db, {
      userId: result.key.referenceId,
      name: result.key.name,
      metadata: result.key.metadata,
    });
  } catch {
    return unauthorized("The API key no longer belongs to a member of this workspace.");
  }
  return serve(request, { principal, meta, credential: `key:${result.key.id}` }, key);
}

async function serveOAuth(request: Request, meta: RequestMeta): Promise<Response> {
  const { db, auth } = await getServerContext();
  const protectedHandler = requireMcpAuth(
    auth,
    async (req, claims) => {
      const userId = typeof claims.sub === "string" ? claims.sub : null;
      const clientId = typeof claims.azp === "string" ? claims.azp : null;
      const organizationId = claims[WORKSPACE_CLAIM];
      if (!userId || !clientId || typeof organizationId !== "string") {
        return unauthorized("The access token is not bound to an Octavo workspace. Connect again.");
      }
      const grant = await activeOAuthGrant(db, { clientId, userId, organizationId });
      if (!grant) return unauthorized("This connection was revoked. Connect again to continue.");
      let principal: Principal;
      try {
        principal = await principalFromOAuth(db, {
          userId,
          organizationId,
          scopes: typeof claims.scope === "string" ? claims.scope : "",
          clientName: grant.clientName,
          clientId,
        });
      } catch {
        return unauthorized("You are no longer a member of this workspace.");
      }
      const token = bearer(req) ?? "";
      return serve(req, { principal, meta, clientId, credential: `oauth:${clientId}:${userId}` }, token);
    },
    { resource: mcpResource(), challengeScopes: MCP_SCOPES },
  );
  return protectedHandler(request);
}

/** `/mcp`: Streamable HTTP, stateless, authenticated by API key or OAuth access token. */
export async function handleMcp(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return withCors(new Response(null, { status: 204 }));
  if (!originAllowed(request)) return withCors(jsonRpcError(403, "Origin not allowed."));

  const meta = requestMeta(request.headers);
  const ipLimit = rateLimit(`mcp:ip:${meta.ip ?? "unknown"}`, { limit: 300, windowMs: 60_000 });
  if (!ipLimit.allowed) return withCors(tooManyRequests(ipLimit));

  const token = bearer(request);
  let response: Response;
  if (token?.startsWith(API_KEY_PREFIX)) response = await serveApiKey(request, token, meta);
  else if (mcpOAuthEnabled()) response = await serveOAuth(request, meta);
  else response = unauthorized("Send an Octavo API key as a bearer token.");
  return withCors(response);
}
