import { resolvePrincipal } from "@octavo/api/procedures";
import { getAvatar } from "@octavo/core/avatars";
import { createFileRoute } from "@tanstack/react-router";
import { apiContext } from "#/server/api-context.ts";
import { errorResponse, fileStorage, jsonError } from "../files/-file-http.ts";

/**
 * GET /api/avatars/:id serves a person's picture or a workspace logo to anyone signed in: people see the
 * logos of all their workspaces, whichever one is active. A replaced picture gets a new id, so responses
 * never change and can be cached for good.
 */
async function serve({ request, params }: { request: Request; params: { id: string } }) {
  try {
    const context = await apiContext(request.headers);
    const session = await context.auth.api.getSession({ headers: request.headers });
    // No session: an API key still may; anything else is refused here.
    if (!session) await resolvePrincipal(context);
    const row = await getAvatar(context.db, params.id);
    const headers = new Headers({
      ETag: `"${row.sha256}"`,
      "Cache-Control": "private, max-age=31536000, immutable",
      Vary: "Cookie, Authorization",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy": "sandbox; default-src 'none'",
    });
    if (request.headers.get("if-none-match") === headers.get("ETag")) {
      return new Response(null, { status: 304, headers });
    }
    const body = await fileStorage().get(row.storageKey);
    if (!body) return jsonError(404, "File not found.");
    headers.set("Content-Type", row.mimeType);
    headers.set("Content-Length", String(row.size));
    return new Response(body, { status: 200, headers });
  } catch (error) {
    return errorResponse(error);
  }
}

export const Route = createFileRoute("/api/avatars/$id")({
  server: { handlers: { GET: serve } },
});
