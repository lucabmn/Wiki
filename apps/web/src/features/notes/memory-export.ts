import type { AppOutputs } from "@octavo/api";
import { client } from "#/lib/orpc.ts";

export type ExportFormat = "json" | "markdown";
export type ExportPart = AppOutputs["notes"]["exportMemory"];

/** "2026-12-07" style file name without the part suffix. */
const wholeName = (part: ExportPart) => part.filename.replace(/-part-\d+-of-\d+(?=\.\w+$)/, "");

/**
 * Large exports come in parts, each a complete document. Joined into one file per format: JSON as one
 * document with all entries; Markdown with one header and every part's entries below it.
 */
export function mergeExportParts(parts: ExportPart[]): {
  filename: string;
  mimeType: string;
  content: string;
} {
  const [first] = parts;
  if (!first) throw new Error("Nothing to export.");
  if (parts.length === 1)
    return { filename: first.filename, mimeType: first.mimeType, content: first.content };
  const filename = wholeName(first);
  if (first.format === "json") {
    const docs = parts.map((p) => JSON.parse(p.content) as { entries: unknown[] } & Record<string, unknown>);
    const [head] = docs;
    const merged = { ...head, part: 1, parts: 1, entries: docs.flatMap((d) => d.entries) };
    return { filename, mimeType: first.mimeType, content: JSON.stringify(merged, null, 2) };
  }
  const bodies = parts.map((p) => {
    const at = p.content.indexOf("\n## ");
    return at === -1 ? "" : p.content.slice(at + 1);
  });
  // The intro of the first part counts only its own entries: count them all again.
  const total = first.totalEntries;
  const trashed = bodies.join("").match(/In the trash since/g)?.length ?? 0;
  const counts = `${total} ${total === 1 ? "entry" : "entries"}${trashed ? `, ${trashed} of them in the trash` : ""}`;
  const head = first.content.indexOf("\n## ");
  const intro = (head === -1 ? first.content : first.content.slice(0, head + 1))
    .replace(/\. Part \d+ of \d+/, "")
    .replace(/\b\d+ (?:entry|entries)(?:, \d+ of them in the trash)?/, counts);
  return { filename, mimeType: first.mimeType, content: `${intro}${bodies.join("")}` };
}

/** Fetches every part of an export (one after the other: each can be a few MB). */
export async function fetchExport(
  format: ExportFormat,
  onProgress?: (part: number, parts: number) => void,
): Promise<ExportPart[]> {
  const first = await client.notes.exportMemory({ format, part: 1 });
  const parts = [first];
  for (let part = 2; part <= first.parts; part++) {
    onProgress?.(part, first.parts);
    parts.push(await client.notes.exportMemory({ format, part }));
  }
  return parts;
}

/** Hands a text file to the browser as a download. */
export function saveFile(file: { filename: string; mimeType: string; content: string }) {
  const url = URL.createObjectURL(new Blob([file.content], { type: `${file.mimeType};charset=utf-8` }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Export everything in one format and download it as one file. */
export async function downloadExport(
  format: ExportFormat,
  onProgress?: (part: number, parts: number) => void,
): Promise<number> {
  const parts = await fetchExport(format, onProgress);
  saveFile(mergeExportParts(parts));
  return parts[0]?.totalEntries ?? 0;
}
