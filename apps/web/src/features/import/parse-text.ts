import { markdownToTiptap, type TiptapNode } from "@octavo/core/markdown";
import { sanitizeDoc, takeTitle, withPlaceholders, ImageBag } from "./doc.ts";
import { MAX_ROWS, type ParsedDoc } from "./types.ts";

/** Text files say nothing about their encoding: UTF-8 (or UTF-16 by its mark) first, then Windows-1252. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const text = (value: string): TiptapNode => ({ type: "text", text: value });

/** Plain text: blank lines separate paragraphs, single line breaks stay. */
export function parsePlainText(source: string): ParsedDoc {
  const content = source
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*(?:\n[ \t]*)+/)
    .map((block) => block.replace(/^\n+|\s+$/g, ""))
    .filter(Boolean)
    .map((block): TiptapNode => ({
      type: "paragraph",
      content: block
        .split("\n")
        .flatMap((line, i) => [...(i ? [{ type: "hardBreak" }] : []), ...(line ? [text(line)] : [])]),
    }));
  return {
    title: null,
    content: { type: "doc", content: content.length ? content : [{ type: "paragraph" }] },
    images: [],
    droppedImages: 0,
  };
}

/** Splits CSV (quotes, line breaks in cells) with the separator that fits: `;` is what German Excel writes. */
export function parseCsv(source: string): string[][] {
  let input = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const declared = /^sep=(.)\n/i.exec(input);
  if (declared) input = input.slice(declared[0].length);
  let separator = declared?.[1];
  if (!separator) {
    const head = input.replace(/"(?:[^"]|"")*"/g, "").split("\n", 1)[0] ?? "";
    const count = (char: string) => head.split(char).length;
    separator = [",", ";", "\t", "|"].reduce((best, char) => (count(char) > count(best) ? char : best));
  }
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i] as string;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (input[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (char === '"' && !cell.trim()) {
      quoted = true;
      cell = "";
    } else if (char === separator || char === "\n") {
      row.push(cell.trim());
      cell = "";
      if (char === "\n") {
        rows.push(row);
        row = [];
      }
    } else cell += char;
  }
  row.push(cell.trim());
  rows.push(row);
  const filled = rows.filter((cells) => cells.some(Boolean));
  const width = Math.max(0, ...filled.map((cells) => cells.findLastIndex(Boolean) + 1));
  return filled.map((cells) => Array.from({ length: width }, (_, i) => cells[i] ?? ""));
}

export function tableNode(rows: string[][]): TiptapNode {
  return {
    type: "table",
    content: rows.map((cells, r) => ({
      type: "tableRow",
      content: cells.map((cell) => ({
        type: r ? "tableCell" : "tableHeader",
        attrs: { colspan: 1, rowspan: 1, colwidth: null },
        content: [
          cell
            ? {
                type: "paragraph",
                content: cell
                  .split("\n")
                  .flatMap((line, i) => [
                    ...(i ? [{ type: "hardBreak" }] : []),
                    ...(line ? [text(line)] : []),
                  ]),
              }
            : { type: "paragraph" },
        ],
      })),
    })),
  };
}

export function parseCsvDoc(source: string): ParsedDoc {
  const rows = parseCsv(source);
  const shown = rows.slice(0, MAX_ROWS + 1);
  return {
    title: null,
    content: { type: "doc", content: shown.length ? [tableNode(shown)] : [{ type: "paragraph" }] },
    images: [],
    droppedImages: 0,
    droppedRows: rows.length - shown.length,
  };
}

/** HTML tags people and tools put into Markdown; Octavo's own (`u`, `mark`, `details`, …) are not listed. */
const DROPPED_TAGS = new Set(
  (
    "a abbr article aside audio b big blockquote body center cite code dd div dl dt em figcaption figure font " +
    "footer h1 h2 h3 h4 h5 h6 header hr html i iframe kbd li main nav ol p picture pre s section small source " +
    "span strong sub sup table tbody td tfoot th thead time tr ul video"
  ).split(" "),
);
const TAG = /<\/?([a-z][a-z\d]*)(?:\s[^<>]*)?\/?>/gi;

/** Rewrites the HTML in one run of Markdown outside code; what has a Markdown form keeps its meaning. */
const htmlToMarkdown = (line: string) =>
  line
    .split(/(`+[^`]*`+)/)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/<img\s[^>]*>/gi, (tag) => {
              const attr = (name: string) =>
                new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i")
                  .exec(tag)
                  ?.slice(1)
                  .find(Boolean) ?? "";
              return attr("src") ? `![${attr("alt").replace(/[[\]]/g, "")}](<${attr("src")}>)` : "";
            })
            .replace(/<\/?(?:strong|b)>/gi, "**")
            .replace(/<br\s*\/?>/gi, line.trimStart().startsWith("|") ? " " : "\\\n")
            // Octavo's own coloured text and alignment blocks stay as they are.
            .replace(TAG, (tag, name: string) =>
              !DROPPED_TAGS.has(name.toLowerCase()) || /^<(?:span data-color|div align)=/i.test(tag)
                ? tag
                : "",
            ),
    )
    .join("");

/** The parts of a line outside HTML comments, which may span lines (`open`). */
function withoutComments(line: string, open: boolean): { text: string; open: boolean } {
  let text = "";
  let at = 0;
  while (at < line.length) {
    const next = line.indexOf(open ? "-->" : "<!--", at);
    if (!open) text += line.slice(at, next < 0 ? undefined : next);
    if (next < 0) break;
    at = next + (open ? 3 : 4);
    open = !open;
  }
  return { text, open };
}

/** Markdown dialects made plain: front matter, comments, HTML tags, Notion callouts and property lists. */
export function normalizeMarkdown(source: string): { title: string | null; markdown: string } {
  let input = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  let title: string | null = null;
  const front = /^---\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(input);
  // Without a `key:` line it is a horizontal rule, not front matter.
  if (front && /^[\w-]+:/m.test(front[1] ?? "")) {
    input = input.slice(front[0].length);
    const named = /^title:[ \t]*(.+)$/im.exec(front[1] ?? "")?.[1]?.trim();
    title = named?.replace(/^(["'])(.*)\1$/, "$2").slice(0, 200) || null;
  }

  const out: string[] = [];
  let fence: string | null = null;
  let aside = false;
  let comment = false;
  // Notion lists a database entry's properties line by line right below its title.
  let properties = false;
  const lines = input.split("\n");
  for (const [i, raw] of lines.entries()) {
    const marker = /^\s*(?:>\s*)?(`{3,}|~{3,})/.exec(raw)?.[1];
    if (fence || marker) {
      out.push(aside ? `> ${raw}` : raw);
      if (!fence) fence = marker ?? null;
      else if (marker?.startsWith(fence) && !raw.trim().slice(marker.length)) fence = null;
      continue;
    }
    const inComment = comment;
    const visible = withoutComments(raw, comment);
    let line = visible.text;
    comment = visible.open;
    if (inComment && comment && !line) continue;
    if (/^\s*<aside>/i.test(line)) {
      aside = true;
      out.push("", "> [!NOTE]");
      line = line.replace(/^\s*<aside>\s*/i, "");
      if (!line) continue;
    }
    const closes = aside && /<\/aside>/i.test(line);
    line = htmlToMarkdown(line);
    if (properties && line.trim() && !/^[^:\n]{1,60}: \S/.test(line)) properties = false;
    if (properties && line.trim() && lines[i + 1]?.trim()) line += "\\";
    else if (properties && line.trim()) properties = false;
    if (i === 0 && /^# /.test(line)) properties = true;
    if (!closes || line.trim()) out.push(aside ? line.replace(/^/gm, "> ") : line);
    if (closes) {
      aside = false;
      out.push("");
    }
  }
  return { title, markdown: out.join("\n") };
}

export function parseMarkdown(source: string, path: string, bag = new ImageBag()): ParsedDoc {
  const { title, markdown } = normalizeMarkdown(source);
  const doc = sanitizeDoc(withPlaceholders(markdownToTiptap(markdown), path, bag));
  const taken = takeTitle(doc);
  return {
    title: taken.title ?? title,
    content: taken.content,
    images: bag.images,
    droppedImages: bag.dropped,
  };
}
