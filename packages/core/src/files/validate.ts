import { fileTypeFromBuffer } from "file-type";

export type FileKind = "image" | "svg" | "document";
export type SniffResult = { mimeType: string; ext: string; kind: FileKind };

/** Raster images the browser may render inline. */
export const INLINE_IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
]);

/** Binary formats identified by their magic bytes, keyed by file-type's mime. */
const SNIFFED: Record<string, { ext: string; kind: FileKind }> = {
  "image/png": { ext: "png", kind: "image" },
  "image/jpeg": { ext: "jpg", kind: "image" },
  "image/webp": { ext: "webp", kind: "image" },
  "image/gif": { ext: "gif", kind: "image" },
  "image/avif": { ext: "avif", kind: "image" },
  "application/pdf": { ext: "pdf", kind: "document" },
  "application/zip": { ext: "zip", kind: "document" },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    ext: "docx",
    kind: "document",
  },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { ext: "xlsx", kind: "document" },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": {
    ext: "pptx",
    kind: "document",
  },
  "application/vnd.oasis.opendocument.text": { ext: "odt", kind: "document" },
  "application/vnd.oasis.opendocument.spreadsheet": { ext: "ods", kind: "document" },
  "application/vnd.oasis.opendocument.presentation": { ext: "odp", kind: "document" },
};

/** Legacy Office files share one container format (CFB); the extension tells them apart. */
const LEGACY_OFFICE: Record<string, string> = {
  doc: "application/msword",
  xls: "application/vnd.ms-excel",
  ppt: "application/vnd.ms-powerpoint",
};

/** Text formats have no magic bytes; they are accepted by extension when the bytes are clean UTF-8. */
const TEXT: Record<string, string> = {
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
};

/**
 * Why an upload was rejected, as a stable id with the values its message names. The English message stays
 * the API text; the web app shows its own per reason, in the reader's language (`editor_upload_error_*`).
 */
export type UploadRejection =
  | { reason: "upload.empty" }
  | { reason: "upload.too_large"; maxMb: number }
  | { reason: "upload.type_blocked"; ext: string }
  | { reason: "upload.type_unsupported" }
  | { reason: "upload.not_an_image" }
  | { reason: "upload.svg_invalid" }
  | { reason: "upload.image_damaged" }
  | { reason: "upload.storage_unavailable" };

export class UploadRejected extends Error {
  readonly status: 413 | 415 | 400 | 503;
  readonly rejection: UploadRejection | undefined;
  constructor(status: 413 | 415 | 400 | 503, message: string, rejection?: UploadRejection) {
    super(message);
    this.name = "UploadRejected";
    this.status = status;
    this.rejection = rejection;
  }
}

const extensionOf = (name: string) => /\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";

function utf8(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function looksLikeSvg(text: string): boolean {
  const head = text
    .replace(/^\uFEFF/, "")
    .trimStart()
    .slice(0, 4096);
  const prolog = /^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?/i.exec(head)?.[0] ?? "";
  return /^<svg[\s>]/i.test(head.slice(prolog.length));
}

/**
 * Decides what an upload really is from its bytes, never from the browser's claimed type.
 * Throws `UploadRejected` for anything outside the allowlist.
 */
export async function sniffUpload(bytes: Uint8Array, name: string): Promise<SniffResult> {
  if (bytes.byteLength === 0) throw new UploadRejected(400, "The file is empty.", { reason: "upload.empty" });
  const ext = extensionOf(name);
  const detected = await fileTypeFromBuffer(bytes);
  if (detected) {
    const known = SNIFFED[detected.mime];
    if (known) return { mimeType: detected.mime, ...known };
    if (detected.mime === "application/x-cfb" && LEGACY_OFFICE[ext])
      return { mimeType: LEGACY_OFFICE[ext], ext, kind: "document" };
    // XML may be an SVG; that is checked as text below.
    if (detected.mime !== "application/xml")
      throw new UploadRejected(415, `Files of type .${detected.ext} cannot be uploaded.`, {
        reason: "upload.type_blocked",
        ext: detected.ext,
      });
  }
  const text = utf8(bytes);
  if (text !== null && (ext === "svg" || looksLikeSvg(text))) {
    if (!looksLikeSvg(text))
      throw new UploadRejected(415, "This file is not a valid SVG image.", { reason: "upload.svg_invalid" });
    return { mimeType: "image/svg+xml", ext: "svg", kind: "svg" };
  }
  const textType = TEXT[ext];
  if (textType && text !== null) return { mimeType: textType, ext, kind: "document" };
  throw new UploadRejected(
    415,
    "This file type is not supported. Upload images, PDFs, text, CSV, Office documents or ZIP archives.",
    { reason: "upload.type_unsupported" },
  );
}

/** A display name without paths or control characters, carrying the sniffed extension. */
export function cleanFileName(name: string, ext: string): string {
  const base = (name.split(/[\\/]/).pop() ?? "")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  const stem = base.replace(/\.[A-Za-z0-9]+$/, "") || "file";
  const current = extensionOf(base);
  const keep =
    current === ext || (ext === "jpg" && current === "jpeg") || (ext === "md" && current === "markdown");
  return keep ? base : `${stem}.${ext}`;
}
