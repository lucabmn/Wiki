import { exportableSpace, exportSpace } from "@octavo/core/export/space-zip";
import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { rateLimit, tooManyRequests } from "#/server/rate-limit.ts";
import { disposition } from "../../-download.ts";
import { errorResponse, filePrincipal, fileStorage } from "../../files/-file-http.ts";

/**
 * GET /api/export/spaces/:id streams the space as a ZIP. With `?check` it only answers whether that would
 * work: the browser saves a download without showing the app why one failed.
 */
async function download({ request, params }: { request: Request; params: { id: string } }) {
  try {
    const { context, principal } = await filePrincipal(request, false);
    const check = new URL(request.url).searchParams.has("check");
    const limit = rateLimit(`export:space:${check ? "check:" : ""}${principal.userId}`, {
      limit: 6,
      windowMs: 60_000,
    });
    if (!limit.allowed) return tooManyRequests(limit);
    if (check) {
      await exportableSpace(context.db, principal, params.id);
      return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    }
    const { name, stream } = await exportSpace(
      context.db,
      fileStorage(),
      principal,
      params.id,
      { untitled: m.common_untitled() },
      context.meta,
    );
    return new Response(stream, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": disposition("attachment", name),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export const Route = createFileRoute("/api/export/spaces/$id")({
  server: { handlers: { GET: download } },
});
