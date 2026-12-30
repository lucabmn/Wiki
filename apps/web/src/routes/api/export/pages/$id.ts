import { exportPageDocx } from "@octavo/core/export/page-docx";
import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { dateTimeFormat } from "#/lib/format.ts";
import { rateLimit, tooManyRequests } from "#/server/rate-limit.ts";
import { disposition } from "../../-download.ts";
import { errorResponse, filePrincipal, fileStorage } from "../../files/-file-http.ts";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** GET /api/export/pages/:id returns the page as a Word document. */
async function download({ request, params }: { request: Request; params: { id: string } }) {
  try {
    const { context, principal } = await filePrincipal(request, false);
    const limit = rateLimit(`export:page:${principal.userId}`, { limit: 30, windowMs: 60_000 });
    if (!limit.allowed) return tooManyRequests(limit);
    const { name, bytes } = await exportPageDocx(context.db, fileStorage(), principal, params.id, {
      labels: {
        untitled: m.common_untitled(),
        file: m.export_doc_file(),
        callout: {
          info: m.editor_callout_info(),
          tip: m.editor_callout_tip(),
          warning: m.editor_callout_warning(),
          danger: m.editor_callout_danger(),
        },
      },
      subtitle: (date) => m.export_doc_updated({ date: dateTimeFormat({ dateStyle: "long" }).format(date) }),
    });
    return new Response(bytes, {
      headers: {
        "Content-Type": DOCX,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": disposition("attachment", name),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export const Route = createFileRoute("/api/export/pages/$id")({
  server: { handlers: { GET: download } },
});
