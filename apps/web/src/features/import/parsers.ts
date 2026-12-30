import { createClientOnlyFn } from "@tanstack/react-start";

/**
 * Each parser is its own chunk, loaded when the first file of its type is read. Client-only, so the server
 * bundle does not carry them either.
 */
export const loadText = createClientOnlyFn(() => import("./parse-text.ts"));
export const loadHtml = createClientOnlyFn(() => import("./parse-html.ts"));
export const loadDocx = createClientOnlyFn(() => import("./parse-docx.ts"));
export const loadPdf = createClientOnlyFn(() => import("./parse-pdf.ts"));
export const loadZip = createClientOnlyFn(() => import("./zip.ts"));
