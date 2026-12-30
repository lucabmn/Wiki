import type { TiptapNode } from "@octavo/db/schema";
import { Marked, type Token, type Tokens, type TokenizerExtension } from "marked";

export type { TiptapNode };
type Mark = NonNullable<TiptapNode["marks"]>[number];

export type CalloutKind = "info" | "tip" | "warning" | "danger";

const ALERT_TO_KIND: Record<string, CalloutKind> = {
  NOTE: "info",
  IMPORTANT: "info",
  TIP: "tip",
  WARNING: "warning",
  CAUTION: "danger",
};
const KIND_TO_ALERT: Record<CalloutKind, string> = {
  info: "NOTE",
  tip: "TIP",
  warning: "WARNING",
  danger: "CAUTION",
};

/** Named text colours; the theme decides the actual shade, so pages stay readable in dark and light. */
export const TEXT_COLORS = ["gray", "red", "orange", "green", "blue", "purple"] as const;
export type TextColor = (typeof TEXT_COLORS)[number];
/** Highlighter colours; yellow is the default `==marker==` and needs no attribute. */
export const HIGHLIGHT_COLORS = ["yellow", "green", "blue", "purple", "red", "gray"] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

export const textColor = (value: unknown): TextColor | null =>
  TEXT_COLORS.includes(value as TextColor) ? (value as TextColor) : null;
/** A highlight colour other than the default yellow, or null. */
export const highlightColor = (value: unknown): Exclude<HighlightColor, "yellow"> | null =>
  value !== "yellow" && HIGHLIGHT_COLORS.includes(value as HighlightColor)
    ? (value as Exclude<HighlightColor, "yellow">)
    : null;

export type TextAlign = "center" | "right" | "justify";
/** Paragraph and heading alignment other than the default left, or null. */
export const textAlign = (value: unknown): TextAlign | null =>
  value === "center" || value === "right" || value === "justify" ? value : null;

export type ImageAlign = "left" | "right";
export const imageAlign = (value: unknown): ImageAlign | null =>
  value === "left" || value === "right" ? value : null;

/** Attribute as a string; anything that is not a string or number becomes "". */
const str = (value: unknown): string =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : "";

const FILE_SRC = /^\/api\/files\/([A-Za-z0-9_-]+)$/;
/** Image display options as a URL fragment: `#size=60`, `#align=left`, or both joined by `&`. */
const IMAGE_FRAGMENT = /#((?:size=\d{1,3}|align=(?:left|right))(?:&(?:size=\d{1,3}|align=(?:left|right)))*)$/;

/** A display width between 10 and 99 percent, or null for the full column width. */
export function imageSize(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(n) && n >= 10 && n < 100 ? Math.round(n) : null;
}

const SIZE_UNITS = ["B", "KB", "MB", "GB"] as const;

/** "840 KB", "1.2 MB": the size people expect to read next to a file name. */
export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  const shown = unit === 0 || value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${shown} ${SIZE_UNITS[unit]}`;
}

/** The byte count of a size written by `formatBytes` (approximate), or null. */
function parseBytes(text: string): number | null {
  const match = /(\d+(?:\.\d+)?) (B|KB|MB|GB)$/.exec(text.trim());
  if (!match) return null;
  return Math.round(Number(match[1]) * 1024 ** SIZE_UNITS.indexOf(match[2] as (typeof SIZE_UNITS)[number]));
}

/** "PDF", "XLSX": the upper-case extension of a file name, or "File". */
export function fileTypeLabel(name: string): string {
  return /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1]?.toUpperCase() ?? "File";
}

export const emptyDoc = (): TiptapNode => ({ type: "doc", content: [{ type: "paragraph" }] });

// ---------------------------------------------------------------------------
// Tiptap JSON -> Markdown
// ---------------------------------------------------------------------------

/** Outermost first, so links wrap emphasis and code stays innermost. */
const MARK_ORDER = ["link", "bold", "italic", "underline", "strike", "textColor", "highlight", "code"];

const DELIMS: Record<string, [string, string]> = {
  bold: ["**", "**"],
  italic: ["_", "_"],
  strike: ["~~", "~~"],
  // Markdown has no underline or colour; inline HTML keeps them and reads fine as text.
  underline: ["<u>", "</u>"],
};

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unescapeHtml = (text: string) =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");

function escapeText(text: string, inTable: boolean): string {
  let out = text
    .replace(/[\\*`[\]<]/g, "\\$&")
    // An underscore inside a word never starts emphasis, so `Q3_report` stays readable.
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_")
    .replace(/~~/g, "\\~\\~")
    .replace(/==/g, "\\=\\=");
  if (inTable) out = out.replace(/\|/g, "\\|");
  return out;
}

function codeSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((s) => s.length));
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** Marks with their meaningful attributes only, so `{ color: null }` and no attributes compare equal. */
function normalMark(mark: Mark): Mark | null {
  switch (mark.type) {
    case "link":
      return { type: "link", attrs: { href: str(mark.attrs?.href) } };
    case "textColor": {
      const color = textColor(mark.attrs?.color);
      return color ? { type: "textColor", attrs: { color } } : null;
    }
    case "highlight": {
      const color = highlightColor(mark.attrs?.color);
      return color ? { type: "highlight", attrs: { color } } : { type: "highlight" };
    }
    default:
      return MARK_ORDER.includes(mark.type) ? { type: mark.type } : null;
  }
}

const sameMark = (a: Mark, b: Mark) => JSON.stringify(a) === JSON.stringify(b);

function sortedMarks(node: TiptapNode): Mark[] {
  return (node.marks ?? [])
    .map(normalMark)
    .filter((m): m is Mark => m !== null)
    .sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type));
}

function openMark(mark: Mark): string {
  if (mark.type === "link") return "[";
  if (mark.type === "textColor") return `<span data-color="${str(mark.attrs?.color)}">`;
  if (mark.type === "highlight")
    return mark.attrs?.color ? `<mark data-color="${str(mark.attrs.color)}">` : "==";
  return DELIMS[mark.type]?.[0] ?? "";
}

function closeMark(mark: Mark): string {
  if (mark.type === "link") {
    const href = str(mark.attrs?.href);
    return `](${/[\s()]/.test(href) ? `<${href}>` : href})`;
  }
  if (mark.type === "textColor") return "</span>";
  if (mark.type === "highlight") return mark.attrs?.color ? "</mark>" : "==";
  return DELIMS[mark.type]?.[1] ?? "";
}

function inlineToMarkdown(nodes: TiptapNode[] = [], inTable = false): string {
  let out = "";
  let active: Mark[] = [];
  let pendingSpace = "";
  const closeTo = (keep: number) => {
    for (let i = active.length - 1; i >= keep; i--) out += closeMark(active[i] as Mark);
    active = active.slice(0, keep);
  };

  for (const node of nodes) {
    if (node.type === "hardBreak") {
      closeTo(0);
      out += pendingSpace + (inTable ? " " : "\\\n");
      pendingSpace = "";
      continue;
    }
    if (node.type === "image") {
      closeTo(0);
      out += pendingSpace + imageToMarkdown(node);
      pendingSpace = "";
      continue;
    }
    if (node.type !== "text" || !node.text) continue;

    const marks = sortedMarks(node);
    const isCode = marks.some((m) => m.type === "code");
    let keep = 0;
    while (keep < active.length && keep < marks.length && sameMark(active[keep] as Mark, marks[keep] as Mark))
      keep++;
    closeTo(keep);

    const [, lead = "", core = "", trail = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(node.text) ?? [];
    out += pendingSpace;
    if (!core) {
      pendingSpace = lead + trail;
      continue;
    }
    out += lead;
    for (const mark of marks.slice(keep)) {
      if (mark.type !== "code") out += openMark(mark);
    }
    active = marks;
    out += isCode ? codeSpan(core) : escapeText(core, inTable);
    pendingSpace = trail;
  }
  closeTo(0);
  return out + pendingSpace;
}

function imageToMarkdown(node: TiptapNode): string {
  const a = node.attrs ?? {};
  const size = imageSize(a.size);
  const align = imageAlign(a.align);
  const options = [size ? `size=${size}` : "", align ? `align=${align}` : ""].filter(Boolean).join("&");
  const src = (a.fileId ? `/api/files/${str(a.fileId)}` : str(a.src)) + (options ? `#${options}` : "");
  const alt = str(a.alt).replace(/[[\]]/g, "");
  const title = a.title ? ` "${str(a.title).replace(/"/g, '\\"')}"` : "";
  return `![${alt}](${src}${title})`;
}

/** An attachment is a link on its own line; the title carries the type and size for readers. */
function attachmentToMarkdown(node: TiptapNode): string {
  const a = node.attrs ?? {};
  const name = str(a.name) || "File";
  const size = typeof a.size === "number" && a.size >= 0 ? `, ${formatBytes(a.size)}` : "";
  return `[${escapeText(name, false)}](/api/files/${str(a.fileId)} "${fileTypeLabel(name)}${size}")`;
}

function detailsToMarkdown(node: TiptapNode): string {
  const summary = node.content?.find((c) => c.type === "detailsSummary");
  const body = node.content?.find((c) => c.type === "detailsContent");
  const title = escapeHtml(
    plainText(summary ?? { type: "text" })
      .replace(/\s+/g, " ")
      .trim(),
  );
  const inner = blocksToMarkdown(body?.content);
  return `<details>\n<summary>${title}</summary>\n\n${inner ? `${inner}\n\n` : ""}</details>`;
}

const indent = (text: string, prefix: string) =>
  text
    .split("\n")
    .map((line, i) => (i === 0 ? line : line ? prefix + line : line))
    .join("\n");

function listItemToMarkdown(item: TiptapNode, marker: string): string {
  const LISTS = ["bulletList", "orderedList", "taskList"];
  let body = "";
  for (const child of item.content ?? []) {
    const md = blockToMarkdown(child);
    if (!md) continue;
    // Nested lists stay tight under their item; other blocks need a blank line.
    body += body ? (LISTS.includes(child.type) ? "\n" : "\n\n") + md : md;
  }
  // The checkbox belongs to the item's text: nested blocks start below it, not behind it.
  return marker + indent(body, " ".repeat(marker.replace(/\[.\] $/, "").length));
}

function tableToMarkdown(node: TiptapNode): string {
  const rows = (node.content ?? []).map((row) =>
    (row.content ?? []).map((cell) =>
      (cell.content ?? [])
        .map((block) => inlineToMarkdown(block.content, true))
        .join(" ")
        .trim(),
    ),
  );
  if (rows.length === 0) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]) => [...r, ...Array<string>(width - r.length).fill("")];
  const line = (r: string[]) => `| ${pad(r).join(" | ")} |`;
  const [header = [], ...body] = rows;
  return [line(header), `| ${Array<string>(width).fill("---").join(" | ")} |`, ...body.map(line)].join("\n");
}

/** Wraps an aligned paragraph or heading the way GitHub renders it; the blank lines keep Markdown inside. */
function aligned(node: TiptapNode, md: string): string {
  const align = textAlign(node.attrs?.textAlign);
  return align && md ? `<div align="${align}">\n\n${md}\n\n</div>` : md;
}

function blockToMarkdown(node: TiptapNode): string {
  switch (node.type) {
    case "paragraph":
      return aligned(node, inlineToMarkdown(node.content));
    case "heading": {
      const level = Math.min(Math.max(Number(node.attrs?.level ?? 1), 1), 6);
      return aligned(node, `${"#".repeat(level)} ${inlineToMarkdown(node.content)}`);
    }
    case "bulletList":
      return (node.content ?? []).map((item) => listItemToMarkdown(item, "- ")).join("\n");
    case "orderedList": {
      const start = Number(node.attrs?.start ?? 1);
      return (node.content ?? []).map((item, i) => listItemToMarkdown(item, `${start + i}. `)).join("\n");
    }
    case "taskList":
      return (node.content ?? [])
        .map((item) => listItemToMarkdown(item, item.attrs?.checked ? "- [x] " : "- [ ] "))
        .join("\n");
    case "blockquote":
      return quote(blocksToMarkdown(node.content));
    case "callout": {
      const kind = (node.attrs?.kind as CalloutKind | undefined) ?? "info";
      return quote(`[!${KIND_TO_ALERT[kind] ?? "NOTE"}]\n${blocksToMarkdown(node.content)}`);
    }
    case "codeBlock": {
      const text = (node.content ?? []).map((c) => c.text ?? "").join("");
      const longest = Math.max(2, ...(text.match(/`{3,}/g) ?? []).map((s) => s.length));
      const fence = "`".repeat(longest + 1);
      return `${fence}${str(node.attrs?.language)}\n${text}\n${fence}`;
    }
    case "horizontalRule":
      return "---";
    case "image":
      return imageToMarkdown(node);
    case "attachment":
      return node.attrs?.fileId ? attachmentToMarkdown(node) : "";
    case "details":
      return detailsToMarkdown(node);
    case "table":
      return tableToMarkdown(node);
    default:
      return node.content ? blocksToMarkdown(node.content) : "";
  }
}

const quote = (text: string) =>
  text
    .split("\n")
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");

function blocksToMarkdown(nodes: TiptapNode[] = []): string {
  return nodes
    .map(blockToMarkdown)
    .filter((s) => s !== "")
    .join("\n\n");
}

/** Serializes a Tiptap document to GitHub-flavoured Markdown (callouts as GitHub alerts). */
export function tiptapToMarkdown(doc: TiptapNode): string {
  const md = blocksToMarkdown(doc.content);
  return md ? `${md}\n` : "";
}

// ---------------------------------------------------------------------------
// Markdown -> Tiptap JSON
// ---------------------------------------------------------------------------

const highlightExtension: TokenizerExtension = {
  name: "highlight",
  level: "inline",
  start: (src) => src.indexOf("=="),
  tokenizer(src) {
    const match = /^==(?=\S)([\s\S]*?\S)==(?!=)/.exec(src);
    if (!match) return undefined;
    return {
      type: "highlight",
      raw: match[0],
      text: match[1] ?? "",
      tokens: this.lexer.inlineTokens(match[1] ?? ""),
    };
  },
};

const marked = new Marked({ gfm: true, extensions: [highlightExtension] });

/** A soft line break in Markdown source is a space, not a line break. */
const unwrap = (value: string) => value.replace(/[ \t]*\r?\n[ \t]*/g, " ");

const text = (value: string, marks: Mark[]): TiptapNode =>
  marks.length ? { type: "text", text: value, marks } : { type: "text", text: value };

type InlineTag = { open: true; type: string; mark: Mark | null } | { open: false; type: string };

/** The inline HTML tags Octavo writes for marks Markdown cannot express. */
function inlineTag(raw: string): InlineTag | null {
  const tag = raw.trim();
  const close = /^<\/(u|span|mark)>$/i.exec(tag);
  if (close) return { open: false, type: (close[1] ?? "").toLowerCase() };
  if (/^<u>$/i.test(tag)) return { open: true, type: "u", mark: { type: "underline" } };
  const span = /^<span data-color="([a-z]+)">$/i.exec(tag);
  if (span) {
    const color = textColor(span[1]);
    return { open: true, type: "span", mark: color ? { type: "textColor", attrs: { color } } : null };
  }
  const mark = /^<mark(?: data-color="([a-z]+)")?>$/i.exec(tag);
  if (mark) {
    const color = highlightColor(mark[1]);
    return {
      open: true,
      type: "mark",
      mark: color ? { type: "highlight", attrs: { color } } : { type: "highlight" },
    };
  }
  return null;
}

function inlineTokens(tokens: Token[] = [], outer: Mark[] = []): TiptapNode[] {
  const out: TiptapNode[] = [];
  // Marks opened by inline HTML tags apply until their closing tag.
  const open: { type: string; mark: Mark | null }[] = [];
  const marks = () => [...outer, ...open.flatMap((o) => (o.mark ? [o.mark] : []))];
  const add = (type: string, t: { tokens?: Token[] }, attrs?: Record<string, unknown>) =>
    out.push(...inlineTokens(t.tokens, [...marks(), attrs ? { type, attrs } : { type }]));

  for (const token of tokens) {
    switch (token.type) {
      case "text":
        if ("tokens" in token && token.tokens?.length) out.push(...inlineTokens(token.tokens, marks()));
        else if (token.text) out.push(text(unwrap(token.text), marks()));
        break;
      case "html": {
        const tag = inlineTag(token.text);
        if (tag?.open) open.push({ type: tag.type, mark: tag.mark });
        else if (tag) {
          const at = open.map((o) => o.type).lastIndexOf(tag.type);
          if (at >= 0) open.splice(at, 1);
        } else if (token.text) out.push(text(token.text, marks()));
        break;
      }
      case "escape":
        if (token.text) out.push(text(token.text, marks()));
        break;
      case "strong":
        add("bold", token as Tokens.Strong);
        break;
      case "em":
        add("italic", token as Tokens.Em);
        break;
      case "del":
        add("strike", token as Tokens.Del);
        break;
      case "highlight":
        add("highlight", token as { tokens?: Token[] });
        break;
      case "codespan":
        if (token.text) out.push(text(token.text, [...marks(), { type: "code" }]));
        break;
      case "link":
        add("link", token as Tokens.Link, { href: (token as Tokens.Link).href });
        break;
      case "br":
        out.push({ type: "hardBreak" });
        break;
      case "image":
        out.push(imageNode(token as Tokens.Image));
        break;
      default:
        if ("text" in token && typeof token.text === "string" && token.text)
          out.push(text(token.text, marks()));
    }
  }
  return mergeText(out);
}

function mergeText(nodes: TiptapNode[]): TiptapNode[] {
  const out: TiptapNode[] = [];
  for (const node of nodes) {
    const prev = out.at(-1);
    if (
      prev?.type === "text" &&
      node.type === "text" &&
      JSON.stringify(prev.marks) === JSON.stringify(node.marks)
    ) {
      prev.text = (prev.text ?? "") + (node.text ?? "");
    } else out.push({ ...node });
  }
  return out;
}

function imageNode(token: Tokens.Image): TiptapNode {
  const fragment = IMAGE_FRAGMENT.exec(token.href);
  const href = fragment ? token.href.slice(0, fragment.index) : token.href;
  const options = new URLSearchParams(fragment?.[1] ?? "");
  const fileId = FILE_SRC.exec(href)?.[1];
  return {
    type: "image",
    attrs: {
      src: href,
      alt: token.text || null,
      title: token.title || null,
      width: null,
      height: null,
      size: imageSize(options.get("size")),
      align: imageAlign(options.get("align")),
      fileId: fileId ?? null,
    },
  };
}

/** A paragraph that is nothing but a link to an uploaded file is an attachment block. */
function attachmentFrom(tokens: Token[] = []): TiptapNode | null {
  const meaningful = tokens.filter((t) => !(t.type === "text" && !t.raw.trim()));
  const [only] = meaningful;
  if (meaningful.length !== 1 || only?.type !== "link") return null;
  const link = only as Tokens.Link;
  const fileId = FILE_SRC.exec(link.href)?.[1];
  if (!fileId) return null;
  return {
    type: "attachment",
    attrs: { fileId, name: link.text.replace(/\\(.)/g, "$1"), size: parseBytes(link.title ?? "") },
  };
}

/** Paragraph from inline tokens; images are lifted out because Octavo images are block nodes. */
function paragraphBlocks(tokens: Token[] = []): TiptapNode[] {
  const attachment = attachmentFrom(tokens);
  if (attachment) return [attachment];
  const inline = inlineTokens(tokens);
  const blocks: TiptapNode[] = [];
  let run: TiptapNode[] = [];
  const flush = () => {
    const trimmed = trimInline(run);
    if (trimmed.length) blocks.push({ type: "paragraph", content: trimmed });
    run = [];
  };
  for (const node of inline) {
    if (node.type === "image") {
      flush();
      blocks.push(node);
    } else run.push(node);
  }
  flush();
  return blocks;
}

function trimInline(nodes: TiptapNode[]): TiptapNode[] {
  const out = nodes.filter((n) => n.type !== "hardBreak" || n !== nodes.at(-1));
  return out.filter((n) => n.type !== "text" || (n.text ?? "").length > 0);
}

const cellNode = (type: "tableHeader" | "tableCell", tokens: Token[]): TiptapNode => {
  const content = trimInline(inlineTokens(tokens).filter((n) => n.type !== "image"));
  return {
    type,
    attrs: { colspan: 1, rowspan: 1, colwidth: null },
    content: [content.length ? { type: "paragraph", content } : { type: "paragraph" }],
  };
};

function listItemContent(item: Tokens.ListItem): TiptapNode[] {
  const blocks = blockTokens(item.tokens.filter((t) => t.type !== "checkbox"));
  if (blocks[0]?.type !== "paragraph") blocks.unshift({ type: "paragraph" });
  return blocks;
}

const htmlText = (token: Token) => (token.type === "html" ? (token as Tokens.HTML).text.trim() : "");
const ALIGN_OPEN = /^<div align="(center|right|justify)">$/i;
const DETAILS_OPEN = /^<details(?:\s+open)?>\s*(?:<summary>([\s\S]*?)<\/summary>)?$/i;

/**
 * The tokens between an opening HTML block (at `start`) and its matching closing tag, and the index
 * of that closing tag. Null when it is never closed.
 */
function enclosed(tokens: Token[], start: number, tag: string): { inner: Token[]; end: number } | null {
  let depth = 0;
  for (let i = start + 1; i < tokens.length; i++) {
    const html = htmlText(tokens[i] as Token).toLowerCase();
    if (html.startsWith(`<${tag}`)) depth++;
    else if (html === `</${tag}>`) {
      if (depth === 0) return { inner: tokens.slice(start + 1, i), end: i };
      depth--;
    }
  }
  return null;
}

function blockTokens(tokens: Token[]): TiptapNode[] {
  const out: TiptapNode[] = [];
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index] as Token;
    switch (token.type) {
      case "space":
      case "def":
        break;
      case "heading": {
        const t = token as Tokens.Heading;
        const content = trimInline(inlineTokens(t.tokens));
        out.push({
          type: "heading",
          attrs: { level: Math.min(t.depth, 3) },
          ...(content.length ? { content } : {}),
        });
        break;
      }
      case "paragraph":
        out.push(...paragraphBlocks((token as Tokens.Paragraph).tokens));
        break;
      case "text": {
        const t = token as Tokens.Text;
        out.push(
          ...paragraphBlocks(t.tokens ?? [{ type: "text", raw: t.text, text: t.text } as Tokens.Text]),
        );
        break;
      }
      case "code": {
        const t = token as Tokens.Code;
        out.push({
          type: "codeBlock",
          attrs: { language: t.lang?.trim() || null },
          ...(t.text ? { content: [{ type: "text", text: t.text }] } : {}),
        });
        break;
      }
      case "hr":
        out.push({ type: "horizontalRule" });
        break;
      case "blockquote": {
        const t = token as Tokens.Blockquote;
        const alert = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i.exec(t.text);
        if (alert) {
          const inner = blockTokens(marked.lexer(t.text.slice(alert[0].length)));
          out.push({
            type: "callout",
            attrs: { kind: ALERT_TO_KIND[(alert[1] ?? "NOTE").toUpperCase()] ?? "info" },
            content: inner.length ? inner : [{ type: "paragraph" }],
          });
        } else {
          const inner = blockTokens(t.tokens);
          out.push({ type: "blockquote", content: inner.length ? inner : [{ type: "paragraph" }] });
        }
        break;
      }
      case "list": {
        const t = token as Tokens.List;
        if (t.items.some((i) => i.task)) {
          out.push({
            type: "taskList",
            content: t.items.map((i) => ({
              type: "taskItem",
              attrs: { checked: Boolean(i.checked) },
              content: listItemContent(i),
            })),
          });
        } else {
          const items = t.items.map((i) => ({ type: "listItem", content: listItemContent(i) }));
          out.push(
            t.ordered
              ? { type: "orderedList", attrs: { start: Number(t.start) || 1 }, content: items }
              : { type: "bulletList", content: items },
          );
        }
        break;
      }
      case "table": {
        const t = token as Tokens.Table;
        out.push({
          type: "table",
          content: [
            { type: "tableRow", content: t.header.map((c) => cellNode("tableHeader", c.tokens)) },
            ...t.rows.map((row) => ({
              type: "tableRow",
              content: row.map((c) => cellNode("tableCell", c.tokens)),
            })),
          ],
        });
        break;
      }
      case "html": {
        const raw = htmlText(token);
        const align = ALIGN_OPEN.exec(raw);
        const block = align ? enclosed(tokens, index, "div") : null;
        if (align && block) {
          const value = textAlign(align[1]?.toLowerCase());
          for (const node of blockTokens(block.inner)) {
            if (node.type === "paragraph" || node.type === "heading")
              node.attrs = { ...node.attrs, textAlign: value };
            out.push(node);
          }
          index = block.end;
          break;
        }
        const details = DETAILS_OPEN.exec(raw);
        const section = details ? enclosed(tokens, index, "details") : null;
        if (details && section) {
          const summary = unescapeHtml(details[1] ?? "").trim();
          const inner = blockTokens(section.inner);
          out.push({
            type: "details",
            content: [
              summary
                ? { type: "detailsSummary", content: [{ type: "text", text: summary }] }
                : { type: "detailsSummary" },
              { type: "detailsContent", content: inner.length ? inner : [{ type: "paragraph" }] },
            ],
          });
          index = section.end;
          break;
        }
        if (raw) out.push({ type: "paragraph", content: [{ type: "text", text: raw }] });
        break;
      }
      default:
        if ("tokens" in token && Array.isArray(token.tokens)) out.push(...paragraphBlocks(token.tokens));
    }
  }
  return out;
}

/** Parses Markdown (GFM, GitHub alerts, `==highlight==`) into a Tiptap document. */
export function markdownToTiptap(markdown: string): TiptapNode {
  const content = blockTokens(marked.lexer(markdown.replace(/\r\n?/g, "\n")));
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

// ---------------------------------------------------------------------------
// Helpers for previews, outlines and search
// ---------------------------------------------------------------------------

/** Plain text of a node tree, blocks separated by newlines. */
export function plainText(node: TiptapNode): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  if (node.type === "attachment") return str(node.attrs?.name);
  const parts = (node.content ?? []).map(plainText);
  const isBlockContainer = (node.content ?? []).some((c) => c.type !== "text" && c.type !== "hardBreak");
  return parts.join(isBlockContainer ? "\n" : "");
}

/** First ~`max` characters of body text (headings skipped), cut at a word boundary. */
export function excerptOf(doc: TiptapNode, max = 220): string {
  const body = (doc.content ?? [])
    .filter((n) => !["heading", "codeBlock", "image", "table", "attachment"].includes(n.type))
    .map(plainText)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (body.length <= max) return body;
  const cut = body.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max * 0.6)).trimEnd()}…`;
}

export type OutlineItem = { level: number; text: string; id: string };

/** Headings in document order with stable slug ids (used for anchors and the outline rail). */
export function outlineOf(doc: TiptapNode): OutlineItem[] {
  const seen = new Map<string, number>();
  return (doc.content ?? [])
    .filter((n) => n.type === "heading")
    .map((n) => {
      const value = plainText(n).trim();
      const base =
        value
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, "-")
          .replace(/^-|-$/g, "") || "section";
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      return { level: Number(n.attrs?.level ?? 1), text: value, id: count ? `${base}-${count + 1}` : base };
    });
}
