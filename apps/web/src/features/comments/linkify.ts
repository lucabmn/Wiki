import { splitPeople } from "@octavo/core/chips";

export type Segment =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; href: string }
  | { kind: "person"; text: string; id: string };

const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
const TRAILING = /[.,;:!?'"*_]+$/;

/** Drops trailing punctuation, and a closing bracket that has no opening partner inside the URL. */
function trimUrl(raw: string): string {
  let url = raw.replace(TRAILING, "");
  while (/[)\]]$/.test(url)) {
    const close = url.at(-1) as ")" | "]";
    const open = close === ")" ? "(" : "[";
    if (url.split(open).length >= url.split(close).length) break;
    url = url.slice(0, -1).replace(TRAILING, "");
  }
  return url;
}

/**
 * Splits plain text into text, people and link segments. Only http(s) links are produced; the caller renders
 * segments as React text and anchors, so nothing in a comment is ever interpreted as HTML.
 */
export function linkify(text: string): Segment[] {
  return splitPeople(text).flatMap((part): Segment[] =>
    part.type === "person" ? [{ kind: "person", text: `@${part.name}`, id: part.id }] : links(part.text),
  );
}

function links(text: string): Segment[] {
  const out: Segment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index;
    const url = trimUrl(match[0]);
    if (!url || /^www\.$/i.test(url)) continue;
    const href = /^www\./i.test(url) ? `https://${url}` : url;
    try {
      const parsed = new URL(href);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
    } catch {
      continue;
    }
    if (start > cursor) out.push({ kind: "text", text: text.slice(cursor, start) });
    out.push({ kind: "link", text: url, href });
    cursor = start + url.length;
  }
  if (cursor < text.length) out.push({ kind: "text", text: text.slice(cursor) });
  return out;
}
