import { countTokens } from "gpt-tokenizer";
import { Marked, type Token, type Tokens } from "marked";

/** Aim for chunks of about this many tokens; sections are never merged across headings. */
export const TARGET_TOKENS = 350;
/** No chunk body exceeds this (the e5 models read at most 512 of their own tokens). */
export const MAX_TOKENS = 400;
/** Prose carried over from the previous chunk when a section is split. */
export const OVERLAP_TOKENS = 50;

export const HEADING_SEPARATOR = " › ";

/**
 * Ordinal of a page's title row in `page_chunk`: a vector of the title alone and no text. Short everyday
 * questions ("robot stopped, what now?") are often closest to what a page is about, which the title says
 * better than any of its passages. Only the vector lane for titles reads these rows.
 */
export const TITLE_ORDINAL = -1;

export type Chunk = {
  ordinal: number;
  /** Heading trail inside the page ("Escalation › Paging"); "" before the first heading. */
  headingPath: string;
  /** Plain text of the innermost heading, used to resolve the anchor on the page. */
  heading: string | null;
  /** Readable plain text (no Markdown syntax): shown as the passage, indexed for full-text search. */
  content: string;
  tokenCount: number;
};

type UnitKind = "prose" | "code" | "table";
type Unit = { text: string; tokens: number; kind: UnitKind };

const marked = new Marked({ gfm: true });

function inlineText(tokens: Token[] = []): string {
  let out = "";
  for (const token of tokens) {
    switch (token.type) {
      case "strong":
      case "em":
      case "del":
      case "link":
        out += inlineText((token as Tokens.Strong).tokens);
        break;
      case "image":
        out += (token as Tokens.Image).text;
        break;
      case "br":
        out += "\n";
        break;
      case "html":
        out += (token as Tokens.HTML).text.replace(/<[^>]*>/g, "");
        break;
      case "codespan":
      case "escape":
        out += (token as Tokens.Codespan).text;
        break;
      default:
        if ("tokens" in token && Array.isArray(token.tokens) && token.tokens.length) {
          out += inlineText(token.tokens);
        } else if ("text" in token && typeof token.text === "string") {
          out += token.text;
        }
    }
  }
  // `==highlight==` is an Octavo extension the plain lexer leaves in the text.
  return out.replace(/==(?=\S)([^=]*?\S)==/g, "$1");
}

/** Plain text of block tokens; lists keep their bullets so they read naturally. */
function blockText(tokens: Token[], depth = 0): string {
  const parts: string[] = [];
  for (const token of tokens) {
    switch (token.type) {
      case "space":
      case "hr":
      case "def":
        break;
      case "heading":
      case "paragraph":
        parts.push(inlineText((token as Tokens.Paragraph).tokens));
        break;
      case "text": {
        const t = token as Tokens.Text;
        parts.push(t.tokens?.length ? inlineText(t.tokens) : t.text);
        break;
      }
      case "code":
        parts.push((token as Tokens.Code).text);
        break;
      case "list":
        parts.push(listItems(token as Tokens.List, depth).join("\n"));
        break;
      case "blockquote":
        parts.push(calloutText(token as Tokens.Blockquote, depth));
        break;
      case "table":
        parts.push(tableRows(token as Tokens.Table).join("\n"));
        break;
      default:
        if ("tokens" in token && Array.isArray(token.tokens)) parts.push(inlineText(token.tokens));
    }
  }
  return parts.filter(Boolean).join("\n");
}

function calloutText(token: Tokens.Blockquote, depth: number): string {
  return blockText(token.tokens, depth)
    .replace(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*\n?/i, "")
    .trim();
}

function listItems(list: Tokens.List, depth: number): string[] {
  const pad = "  ".repeat(depth);
  const start = typeof list.start === "number" ? list.start : 1;
  return list.items.map((item, i) => {
    const marker = list.ordered ? `${start + i}.` : item.task ? (item.checked ? "- [x]" : "- [ ]") : "-";
    const body = blockText(
      item.tokens.filter((t) => t.type !== "checkbox"),
      depth + 1,
    );
    return `${pad}${marker} ${body}`;
  });
}

function tableRows(table: Tokens.Table): string[] {
  const row = (cells: Tokens.TableCell[]) => cells.map((c) => inlineText(c.tokens).trim()).join(" | ");
  return [row(table.header), ...table.rows.map(row)];
}

const unit = (text: string, kind: UnitKind): Unit => ({ text, kind, tokens: countTokens(text) });

/** Splits text that is too long on its own into pieces of at most MAX_TOKENS, on natural boundaries. */
function splitOversized(u: Unit): Unit[] {
  if (u.tokens <= MAX_TOKENS) return [u];
  if (u.kind === "table") {
    const [header = "", ...rows] = u.text.split("\n");
    return packLines(rows, u.kind, header);
  }
  if (u.kind === "code") return packLines(u.text.split("\n"), u.kind);
  const sentences = u.text.match(/[^.!?\n]+(?:[.!?]+["')\]]*|\n|$)\s*/g) ?? [u.text];
  return packLines(sentences.map((s) => s.trim()).filter(Boolean), u.kind, undefined, " ");
}

/** Greedy packing of lines (or sentences) into units under MAX_TOKENS; tables repeat their header row. */
function packLines(lines: string[], kind: UnitKind, header?: string, joiner = "\n"): Unit[] {
  const out: Unit[] = [];
  const headerTokens = header ? countTokens(header) + 1 : 0;
  let current: string[] = [];
  let tokens = headerTokens;
  const flush = () => {
    if (!current.length) return;
    out.push(unit([...(header ? [header] : []), ...current].join(joiner), kind));
    current = [];
    tokens = headerTokens;
  };
  for (const line of lines) {
    const lineTokens = countTokens(line) + 1;
    if (current.length && tokens + lineTokens > MAX_TOKENS) flush();
    if (headerTokens + lineTokens > MAX_TOKENS) {
      // A single line longer than the cap: cut it by words as a last resort.
      for (const piece of hardCut(line, MAX_TOKENS - headerTokens)) {
        current.push(piece);
        flush();
      }
      continue;
    }
    current.push(line);
    tokens += lineTokens;
  }
  flush();
  return out;
}

function hardCut(text: string, max: number): string[] {
  const words = text.split(/(\s+)/);
  const out: string[] = [];
  let current = "";
  for (const word of words) {
    if (current && countTokens(current + word) > max) {
      out.push(current.trim());
      current = "";
    }
    current += word;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** Last sentences of a prose unit, up to OVERLAP_TOKENS, to give the next chunk some context. */
function overlapTail(u: Unit | undefined): Unit | null {
  if (!u || u.kind !== "prose") return null;
  const sentences = u.text.match(/[^.!?\n]+(?:[.!?]+["')\]]*|\n|$)\s*/g) ?? [];
  let tail = "";
  for (let i = sentences.length - 1; i >= 0; i--) {
    const next = (sentences[i] ?? "") + tail;
    if (countTokens(next) > OVERLAP_TOKENS) break;
    tail = next;
  }
  tail = tail.trim();
  return tail ? unit(tail, "prose") : null;
}

type Section = { path: string[]; units: Unit[] };

function sections(markdown: string): Section[] {
  const out: Section[] = [{ path: [], units: [] }];
  const stack: { level: number; text: string }[] = [];
  for (const token of marked.lexer(markdown.replace(/\r\n?/g, "\n"))) {
    const current = out.at(-1) as Section;
    switch (token.type) {
      case "heading": {
        const h = token as Tokens.Heading;
        while (stack.length && (stack.at(-1)?.level ?? 0) >= h.depth) stack.pop();
        stack.push({ level: h.depth, text: inlineText(h.tokens).trim() });
        out.push({ path: stack.map((s) => s.text), units: [] });
        break;
      }
      case "list":
        for (const item of listItems(token as Tokens.List, 0)) current.units.push(unit(item, "prose"));
        break;
      case "code":
        current.units.push(unit((token as Tokens.Code).text, "code"));
        break;
      case "table":
        current.units.push(unit(tableRows(token as Tokens.Table).join("\n"), "table"));
        break;
      default: {
        const text = blockText([token]).trim();
        if (text) current.units.push(unit(text, "prose"));
      }
    }
  }
  return out;
}

/**
 * Heading-aware chunking of a page's Markdown. Each heading starts a new chunk; long sections are packed
 * into ~TARGET_TOKENS chunks on block boundaries (list items, table rows and code lines are never cut), with a
 * short prose overlap between consecutive chunks of the same section.
 */
export function chunkMarkdown(markdown: string): Chunk[] {
  const chunks: Chunk[] = [];
  for (const section of sections(markdown)) {
    const headingPath = section.path.join(HEADING_SEPARATOR);
    const heading = section.path.at(-1) ?? null;
    let current: Unit[] = [];
    let tokens = 0;
    let hasNew = false;
    const flush = () => {
      if (!hasNew) return;
      const content = current.map((u) => u.text).join("\n\n");
      chunks.push({
        ordinal: chunks.length,
        headingPath,
        heading,
        content,
        tokenCount: countTokens(content),
      });
      const carry = overlapTail(current.at(-1));
      current = carry ? [carry] : [];
      tokens = carry?.tokens ?? 0;
      hasNew = false;
    };
    for (const u of section.units.flatMap(splitOversized)) {
      if (hasNew && tokens + u.tokens > TARGET_TOKENS) flush();
      if (tokens + u.tokens > MAX_TOKENS) {
        // The overlap would push this chunk over the cap: drop it.
        current = [];
        tokens = 0;
      }
      current.push(u);
      tokens += u.tokens + 1;
      hasNew = true;
    }
    flush();
  }
  return chunks;
}

/** The text that gets embedded: page title and heading trail give the passage its context. */
export function embeddingText(title: string, chunk: Pick<Chunk, "headingPath" | "content">): string {
  const head = [title.trim(), chunk.headingPath].filter(Boolean).join(HEADING_SEPARATOR);
  return head ? `${head}\n\n${chunk.content}` : chunk.content;
}
