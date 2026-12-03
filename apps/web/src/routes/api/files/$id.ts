import { getFile } from "@octavo/core/files/service";
import { INLINE_IMAGE_TYPES } from "@octavo/core/files/validate";
import { createFileRoute } from "@tanstack/react-router";
import { errorResponse, filePrincipal, fileStorage, jsonError } from "./-file-http.ts";

function disposition(kind: "inline" | "attachment", name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** GET /api/files/:id streams the file after a per-request access check. */
async function download({ request, params }: { request: Request; params: { id: string } }) {
  try {
    const { context, principal } = await filePrincipal(request, false);
    const file = await getFile(context.db, principal, params.id);
    const etag = `"${file.sha256}"`;
    const inline =
      INLINE_IMAGE_TYPES.has(file.mimeType) && !new URL(request.url).searchParams.has("download");
    const headers = new Headers({
      ETag: etag,
      // Private: access is checked per user. Revalidation with the ETag re-runs the check cheaply.
      "Cache-Control": "private, max-age=3600",
      Vary: "Cookie, Authorization",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      // Nothing we serve may run script, including SVG opened directly.
      "Content-Security-Policy":
        "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
      "Content-Disposition": disposition(inline ? "inline" : "attachment", file.name),
    });
    if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
    const body = await fileStorage().get(file.storageKey);
    if (!body) return jsonError(404, "File not found.");
    headers.set("Content-Type", file.mimeType);
    headers.set("Content-Length", String(file.size));
    return new Response(body, { status: 200, headers });
  } catch (error) {
    return errorResponse(error);
  }
}

export const Route = createFileRoute("/api/files/$id")({
  server: { handlers: { GET: download } },
});
