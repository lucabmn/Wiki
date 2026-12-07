import { uploadFile } from "@octavo/core/files/service";
import { env } from "@octavo/env";
import { createFileRoute } from "@tanstack/react-router";
import { rateLimit, tooManyRequests } from "#/server/rate-limit.ts";
import { errorResponse, filePrincipal, fileStorage, jsonError } from "./-file-http.ts";

const maxBytes = () => Math.floor(env.UPLOAD_MAX_MB * 1_048_576);

/** POST /api/files (multipart: `file`, optional `pageId`) → the stored file's metadata and URL. */
async function upload({ request }: { request: Request }): Promise<Response> {
  try {
    const declared = Number(request.headers.get("content-length") ?? 0);
    // Multipart framing adds a little; anything far beyond the cap is refused before reading it.
    if (declared > maxBytes() + 64 * 1024) {
      return jsonError(413, `Files can be at most ${env.UPLOAD_MAX_MB} MB.`, {
        reason: "upload.too_large",
        maxMb: env.UPLOAD_MAX_MB,
      });
    }
    const { context, principal } = await filePrincipal(request, true);
    const limited = rateLimit(`upload:${principal.userId}`, { limit: 120, windowMs: 60_000 });
    if (!limited.allowed) return tooManyRequests(limited);

    const form = await request.formData().catch(() => null);
    const entry = form?.get("file");
    if (!(entry instanceof File)) return jsonError(400, 'Attach the file as the multipart field "file".');
    const pageId = form?.get("pageId");
    const result = await uploadFile(
      context.db,
      fileStorage(),
      principal,
      {
        name: entry.name || "file",
        bytes: new Uint8Array(await entry.arrayBuffer()),
        pageId: typeof pageId === "string" && pageId ? pageId : null,
      },
      { maxBytes: maxBytes() },
      context.meta,
    );
    return Response.json(result, { status: 201, headers: { "cache-control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

export const Route = createFileRoute("/api/files/")({
  server: { handlers: { POST: upload } },
});
