import { getFile } from "@octavo/core/files/service";
import { INLINE_IMAGE_TYPES } from "@octavo/core/files/validate";
import { sharedFile } from "@octavo/core/share";
import { createFileRoute } from "@tanstack/react-router";
import { getServerContext } from "#/server/context.ts";
import { disposition } from "../-download.ts";
import { errorResponse, filePrincipal, fileStorage, jsonError } from "./-file-http.ts";

async function fileFor(request: Request, id: string, share: string | null) {
  if (share !== null) return sharedFile((await getServerContext()).db, share, id);
  const { context, principal } = await filePrincipal(request, false);
  return getFile(context.db, principal, id);
}

/**
 * GET /api/files/:id streams the file after a per-request access check. With `?share=<token>` it answers
 * people without an account, for files on that public page only.
 */
async function download({ request, params }: { request: Request; params: { id: string } }) {
  try {
    const query = new URL(request.url).searchParams;
    const share = query.get("share");
    const file = await fileFor(request, params.id, share);
    const etag = `"${file.sha256}"`;
    const inline = INLINE_IMAGE_TYPES.has(file.mimeType) && !query.has("download");
    const headers = new Headers({
      ETag: etag,
      // Private: access is checked per user. Revalidation with the ETag re-runs the check cheaply; for a
      // public link that happens every time, so ending it works at once.
      "Cache-Control": share === null ? "private, max-age=3600" : "private, no-cache",
      Vary: "Cookie, Authorization",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      // Nothing we serve may run script, including SVG opened directly.
      "Content-Security-Policy":
        "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
      "Content-Disposition": disposition(inline ? "inline" : "attachment", file.name),
    });
    if (share !== null) headers.set("X-Robots-Tag", "noindex, nofollow");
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
