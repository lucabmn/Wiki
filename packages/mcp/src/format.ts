import type { ResolvedWikiLink } from "@octavo/core/wikilinks";

/** Full timestamp for structured results. */
export const iso = (date: Date) => date.toISOString();

/** Short UTC time for the text a model reads: "2026-11-30 14:05 UTC". */
export const when = (date: Date) => `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;

export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

export const titleOf = (title: string | null | undefined) => title?.trim() || "Untitled";

/** Where a page lives, as the model should understand it. */
export function areaOf(page: { isPrivate: boolean; isMemory: boolean; spaceName: string }): string {
  if (page.isMemory) return "your memory";
  if (page.isPrivate) return "private note";
  return `space: ${page.spaceName}`;
}

export const viaText = (via: string | null | undefined) => (via ? ` via ${via}` : "");

export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** One line telling the AI that secrets were dropped from what it wrote, or nothing. */
export const redactionNote = (count: number | undefined) =>
  count
    ? `Removed ${plural(count, "secret")} (passwords, keys, tokens or <private> text) before saving; ${count === 1 ? "it was" : "they were"} not stored.`
    : "";

/** One line about `[[…]]` links in written Markdown, or nothing when there were none. */
export function wikiLinkNote(links: ResolvedWikiLink[]): string {
  if (!links.length) return "";
  const linked = links.filter((l) => l.pageId);
  const missing = links.filter((l) => !l.pageId).map((l) => `[[${l.title}]]`);
  const parts = [
    linked.length ? `Linked ${plural(linked.length, "page")}.` : "",
    missing.length
      ? `No page found for ${missing.join(", ")}; left as text (check the exact title with search).`
      : "",
  ].filter(Boolean);
  return `\n${parts.join(" ")}`;
}
