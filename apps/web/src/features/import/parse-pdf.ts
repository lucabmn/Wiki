import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
// A bundled file on our own origin; the CSP allows no other worker.
// oxlint-disable-next-line import/default -- Vite adds the default export for ?url.
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { takeTitle } from "./doc.ts";
import { type PdfItem, type PdfPage, pdfToDoc } from "./pdf-layout.ts";
import { ImportProblem, type ParsedDoc } from "./types.ts";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** Fewer characters per page than this (stamps, page numbers) means the pages are pictures of text. */
const MIN_CHARS_PER_PAGE = 5;

export async function parsePdf(bytes: Uint8Array<ArrayBuffer>, signal?: AbortSignal): Promise<ParsedDoc> {
  const task = pdfjs.getDocument({
    // pdf.js hands the buffer to its worker, which would empty ours.
    data: bytes.slice(),
    // Only text is read: no fonts, no WebAssembly image decoders (the CSP forbids them), no requests.
    disableFontFace: true,
    useWasm: false,
    useWorkerFetch: false,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    const pages: PdfPage[] = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      signal?.throwIfAborted();
      const page = await pdf.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const { items } = await page.getTextContent();
      const runs: PdfItem[] = [];
      for (const item of items) {
        if (!("str" in item)) continue;
        const [a, b, c, d, x, y] = pdfjs.Util.transform(viewport.transform, item.transform) as number[];
        const size = Math.hypot(c ?? 0, d ?? 0);
        // Rotated text is a watermark or a label in a drawing.
        if (Math.abs(b ?? 0) > 0.1 * Math.abs(a ?? 1) || size < 1) continue;
        runs.push({ text: item.str, x: x ?? 0, y: y ?? 0, width: item.width, size, font: item.fontName });
      }
      pages.push({ height: viewport.height, items: runs });
      page.cleanup();
    }
    const chars = pages.reduce(
      (sum, page) => sum + page.items.reduce((n, item) => n + item.text.replace(/\s/g, "").length, 0),
      0,
    );
    if (chars < MIN_CHARS_PER_PAGE * pages.length) throw new ImportProblem("no_text");
    return { ...takeTitle(pdfToDoc(pages)), images: [], droppedImages: 0 };
  } catch (error) {
    if (error instanceof ImportProblem || signal?.aborted) throw error;
    const name = error instanceof Error ? error.name : "";
    throw new ImportProblem(name === "PasswordException" ? "password" : "damaged");
  } finally {
    await task.destroy();
  }
}
