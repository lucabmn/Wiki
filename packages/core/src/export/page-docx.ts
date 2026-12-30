import type { Database } from "@octavo/db";
import type { TiptapNode } from "@octavo/db/schema";
import { assert } from "../access.ts";
import { DomainError } from "../errors.ts";
import { getFile } from "../files/service.ts";
import type { StorageDriver } from "../files/storage.ts";
import { loadPage } from "../pages.ts";
import type { Principal } from "../principal.ts";
import { type DocxImage, type DocxLabels, writeDocx } from "./docx.ts";
import { safeFileName } from "./names.ts";

/** Longest edge of a picture in the document: sharp in print, small enough to mail. */
const MAX_EDGE = 1600;
/** All pictures of one document together; further ones are named by their alt text. */
const MAX_IMAGES_BYTES = 48 * 1_048_576;

/** Word reads PNG and JPEG everywhere, so every other format is converted. */
async function forWord(bytes: Uint8Array): Promise<DocxImage | null> {
  const { default: sharp } = await import("sharp");
  try {
    const source = sharp(bytes, { limitInputPixels: 100_000_000 });
    const { format, hasAlpha } = await source.metadata();
    const jpg = format === "jpeg" || (!hasAlpha && (format === "webp" || format === "heif"));
    const sized = source
      .rotate()
      .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true });
    const { data, info } = await (jpg ? sized.jpeg({ quality: 85 }) : sized.png()).toBuffer({
      resolveWithObject: true,
    });
    return { bytes: new Uint8Array(data), type: jpg ? "jpg" : "png", width: info.width, height: info.height };
  } catch {
    return null;
  }
}

function imageIds(doc: TiptapNode): Set<string> {
  const ids = new Set<string>();
  const visit = (node: TiptapNode) => {
    if (node.type === "image" && typeof node.attrs?.fileId === "string") ids.add(node.attrs.fileId);
    for (const child of node.content ?? []) visit(child);
  };
  visit(doc);
  return ids;
}

export type ExportText = { labels: DocxLabels; subtitle: (updatedAt: Date) => string };

/** One page as a Word file, with the pictures the caller may see. */
export async function exportPageDocx(
  db: Database,
  storage: StorageDriver,
  principal: Principal,
  pageId: string,
  text: ExportText,
): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer> }> {
  assert(principal.via === "session", "api.browser_only", "Export pages in Octavo in your browser.");
  const { page } = await loadPage(db, principal, pageId);
  const images = new Map<string, DocxImage>();
  let left = MAX_IMAGES_BYTES;
  // One after the other: a page full of photos never holds more than one original in memory.
  for (const id of imageIds(page.content)) {
    if (left <= 0) break;
    try {
      const file = await getFile(db, principal, id);
      const body = await storage.get(file.storageKey);
      const image = body && (await forWord(new Uint8Array(await new Response(body).arrayBuffer())));
      if (!image) continue;
      images.set(id, image);
      left -= image.bytes.byteLength;
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
    }
  }
  const { labels } = text;
  return {
    name: `${safeFileName(page.title, labels.untitled)}.docx`,
    bytes: await writeDocx({
      title: page.title,
      subtitle: text.subtitle(page.updatedAt),
      doc: page.content,
      images,
      labels,
    }),
  };
}
