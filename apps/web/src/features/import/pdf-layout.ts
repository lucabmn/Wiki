import type { TiptapNode } from "@octavo/core/markdown";
import { tableNode } from "./parse-text.ts";

/** A run of text as the PDF places it; `y` is the baseline, measured from the top of the page. */
export type PdfItem = { text: string; x: number; y: number; width: number; size: number; font: string };
export type PdfPage = { height: number; items: PdfItem[] };

type Cell = { text: string; x: number; right: number };
type Line = {
  cells: Cell[];
  text: string;
  x: number;
  right: number;
  y: number;
  size: number;
  /** The one font of the line, or null when it mixes several. */
  font: string | null;
  page: number;
};

/** Joins the runs that share a baseline; wide gaps start a new cell, small ones are spaces. */
function linesOf(page: PdfPage, number: number): Line[] {
  const lines: { items: PdfItem[]; y: number; size: number }[] = [];
  for (const item of page.items) {
    if (!item.text.trim()) continue;
    const line = lines.at(-1);
    if (line && Math.abs(line.y - item.y) <= 0.45 * Math.max(line.size, item.size)) {
      line.items.push(item);
      if (item.size > line.size) Object.assign(line, { size: item.size, y: item.y });
    } else lines.push({ items: [item], y: item.y, size: item.size });
  }
  return lines.map(({ items, y, size }) => {
    const cells: Cell[] = [];
    for (const item of items.sort((a, b) => a.x - b.x)) {
      const text = item.text.replace(/[\s\u00A0]+/g, " ");
      const cell = cells.at(-1);
      const gap = cell ? item.x - cell.right : 0;
      if (!cell || gap > 1.8 * size) cells.push({ text, x: item.x, right: item.x + item.width });
      else {
        const spaced = cell.text.endsWith(" ") || text.startsWith(" ");
        cell.text += (gap > 0.15 * size && !spaced ? " " : "") + text;
        cell.right = Math.max(cell.right, item.x + item.width);
      }
    }
    for (const cell of cells) cell.text = cell.text.trim();
    const fonts = new Set(items.map((item) => item.font));
    return {
      cells,
      text: cells.map((cell) => cell.text).join(" "),
      x: cells[0]?.x ?? 0,
      right: Math.max(...cells.map((cell) => cell.right)),
      y,
      size,
      font: fonts.size === 1 ? (items[0]?.font ?? null) : null,
      page: number,
    };
  });
}

const PAGE_NUMBER =
  /^(?:(?:Seite|Page|S\.|p\.)\s*\d+(?:\s*(?:von|of|\/)\s*\d+)?|[-–—]?\s*\d{1,4}\s*[-–—]?|\d+\s*(?:von|of|\/)\s*\d+)$/i;

/** Running heads, footers and page numbers: lines near the page edge that return from page to page. */
function withoutRunningHeads(pages: PdfPage[], lines: Line[], bodySize: number): Line[] {
  const inMargin = (line: Line) => {
    const height = pages[line.page]?.height ?? 0;
    return (line.y < height * 0.11 || line.y > height * 0.9) && line.size <= bodySize * 1.15;
  };
  /** The text itself, and once per number in it the text with that number relative to the page. */
  const keys = (line: Line) => {
    const place = Math.round(line.y / 6);
    const out = [`${place}|${line.text}`];
    for (const match of line.text.matchAll(/\d+/g))
      out.push(
        `${place}|${line.text.slice(0, match.index)}#${Number(match[0]) - line.page}${line.text.slice(match.index + match[0].length)}`,
      );
    return out;
  };
  const seen = new Map<string, Set<number>>();
  for (const line of lines)
    if (inMargin(line))
      for (const key of keys(line)) seen.set(key, (seen.get(key) ?? new Set()).add(line.page));
  const often = Math.max(2, pages.length * 0.4);
  return lines.filter(
    (line) =>
      !inMargin(line) ||
      !(PAGE_NUMBER.test(line.text) || keys(line).some((key) => (seen.get(key)?.size ?? 0) >= often)),
  );
}

/** The value most characters have. */
function mostCommon<T>(lines: Line[], value: (line: Line) => T): T | undefined {
  const counts = new Map<T, number>();
  for (const line of lines) counts.set(value(line), (counts.get(value(line)) ?? 0) + line.text.length);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
const roundSize = (size: number) => Math.round(size * 2) / 2;

const BULLET = /^(?:[•‣⁃◦▪▫●○■□➢➤✓✔·*\uF0B7\uF0A7\uF0D8\uF0FC])\s*(?=\S|$)/u;
const DASH = /^[-–—]\s+/;
const NUMBER = /^(\d{1,3})[.)]\s+/;
const LETTER = /^([a-z])\)\s+/;
const endsSentence = (text: string) => /[.!?:;][")“”»’]?$/.test(text);

/** Joins two lines of a paragraph: words split at the line end grow back together. */
export function joinLines(before: string, after: string): string {
  if (/\u00AD$/.test(before)) return before.slice(0, -1) + after;
  if (/\p{L}-$/u.test(before)) {
    // "Ein- und Ausgang" keeps its hyphen, and so does "Nord-Süd-…".
    if (/^(?:und|oder|bzw\.|sowie|bis|and|or|to)\s/.test(after)) return `${before} ${after}`;
    return /^\p{Ll}/u.test(after) ? before.slice(0, -1) + after : before + after;
  }
  return `${before} ${after}`;
}

type Block =
  | { type: "heading"; text: string; size: number | null }
  | { type: "paragraph"; text: string }
  | { type: "item"; ordered: boolean; start: number; x: number; text: string }
  | { type: "table"; rows: string[][] };

/** Consecutive lines whose cells stand below each other, at least three of them. */
function tableAt(lines: Line[], start: number): string[][] | null {
  const first = lines[start];
  if (!first || first.cells.length < 2 || isMarker(first.cells[0]?.text ?? "")) return null;
  let end = start + 1;
  for (; end < lines.length; end++) {
    const line = lines[end] as Line;
    const above = lines[end - 1] as Line;
    const aligned =
      line.page === first.page &&
      line.cells.length === first.cells.length &&
      line.y - above.y < 3.5 * line.size &&
      line.cells.every((cell, i) => {
        const other = above.cells[i] as Cell;
        return cell.x < other.right && other.x < cell.right;
      });
    if (!aligned) break;
  }
  return end - start >= 3 ? lines.slice(start, end).map((line) => line.cells.map((cell) => cell.text)) : null;
}
const isMarker = (text: string) => /^(?:[^\p{L}\d\s]|\d{1,3}[.)]|[a-z]\))$/u.test(text);

function blocksOf(lines: Line[], bodySize: number, bodyFont: string | null | undefined): Block[] {
  const spacing =
    median(
      lines.flatMap((line, i) => {
        const above = lines[i - 1];
        const gap = above?.page === line.page ? (line.y - above.y) / line.size : 0;
        return gap > 0.8 && gap < 2.5 && roundSize(line.size) === bodySize ? [gap] : [];
      }),
    ) ?? 1.2;
  /** Right edge of the column a line belongs to: the widest nearby line of its size above or below it. */
  const columnRight = (line: Line) =>
    Math.max(
      ...lines
        .filter(
          (other) =>
            other.page === line.page &&
            Math.abs(other.y - line.y) < 25 * line.size &&
            Math.abs(other.size - line.size) <= 0.1 * line.size &&
            other.x < line.right &&
            line.x < other.right,
        )
        .map((other) => other.right),
    );

  const isHeading = (
    line: Line,
    above: Line | undefined,
    below: Line | undefined,
  ): "size" | "font" | null => {
    if (line.text.length > 160 || !/\p{L}/u.test(line.text)) return null;
    if (line.size >= bodySize * 1.15) return "size";
    const apart = !above || above.page !== line.page || line.y - above.y > spacing * line.size * 1.25;
    const alone = !below || below.font !== line.font;
    return line.font !== null &&
      line.font !== bodyFont &&
      line.size >= bodySize * 0.98 &&
      line.cells.length === 1 &&
      line.text.length <= 80 &&
      /^[\p{Lu}\d]/u.test(line.text) &&
      !/[.,;:!?]$/.test(line.text) &&
      apart &&
      alone
      ? "font"
      : null;
  };

  const blocks: Block[] = [];
  let last: Line | undefined;
  let lastNumber = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as Line;
    const above = lines[i - 1];
    const current = blocks.at(-1);
    const gap = last && last.page === line.page ? (line.y - last.y) / line.size : null;
    const sameSize = last !== undefined && Math.abs(last.size - line.size) <= 0.1 * line.size;

    const rows = tableAt(lines, i);
    if (rows) {
      blocks.push({ type: "table", rows });
      i += rows.length - 1;
      last = undefined;
      continue;
    }

    const heading = isHeading(line, above, lines[i + 1]);
    if (heading) {
      const size = heading === "size" ? roundSize(line.size) : null;
      if (current?.type === "heading" && size !== null && current.size === size && gap !== null && gap < 1.7)
        current.text = joinLines(current.text, line.text);
      else blocks.push({ type: "heading", text: line.text, size });
      last = line;
      continue;
    }

    const text = current && "text" in current ? current.text : "";
    const roomLeft = last ? columnRight(last) - last.right : 0;
    const firstWord = /^\S+/.exec(line.text)?.[0].length ?? 0;
    // The next word would have fitted: the author ended the line on purpose.
    const deliberate = roomLeft > (firstWord * 0.55 + 1) * line.size;
    const near = gap === null ? last !== undefined && !endsSentence(text) : gap > 0 && gap <= spacing * 1.35;

    const bullet =
      BULLET.exec(line.text) ??
      (!near || deliberate || endsSentence(text) || current?.type === "item" ? DASH.exec(line.text) : null);
    const number = NUMBER.exec(line.text);
    const value = Number(number?.[1] ?? 0);
    const letter = LETTER.exec(line.text);
    // "3. Oktober" at the start of a line is no list item unless 1. and 2. came before.
    const ordered = number && (value === 1 || value === lastNumber + 1) ? number : letter;
    const marker = bullet ?? ordered;
    if (marker) {
      if (ordered && ordered === number) lastNumber = value;
      const own = line.text.slice(marker[0].length).trim();
      blocks.push({
        type: "item",
        ordered: marker !== bullet,
        start: marker === number ? value : 1,
        x: line.x,
        text: own,
      });
      last = line;
      continue;
    }

    const continues =
      near &&
      sameSize &&
      (current?.type === "paragraph"
        ? !(endsSentence(text) && (deliberate || line.x > (last?.x ?? 0) + 0.8 * line.size))
        : current?.type === "item" &&
          (line.x > current.x + 0.5 * line.size || (!deliberate && !endsSentence(text))));
    if (continues && current && "text" in current) {
      current.text =
        deliberate && gap !== null ? `${current.text}\n${line.text}` : joinLines(current.text, line.text);
    } else blocks.push({ type: "paragraph", text: line.text });
    last = line;
  }
  return blocks.filter((block) => block.type === "table" || block.text.trim());
}

const inline = (value: string): TiptapNode[] =>
  value
    .replace(/\u00AD/g, "")
    .split("\n")
    .flatMap((line, i) => [
      ...(i ? [{ type: "hardBreak" }] : []),
      ...(line.trim() ? [{ type: "text", text: line.trim() }] : []),
    ]);

type Item = Extract<Block, { type: "item" }>;

/** Nests list items by their indentation. */
function listNodes(items: Item[]): TiptapNode[] {
  const out: TiptapNode[] = [];
  const stack: { x: number; ordered: boolean; list: TiptapNode & { content: TiptapNode[] } }[] = [];
  for (const item of items) {
    while (stack.length && item.x < (stack.at(-1)?.x ?? 0) - 3) stack.pop();
    let top = stack.at(-1);
    if (top && Math.abs(item.x - top.x) <= 3 && top.ordered !== item.ordered) {
      stack.pop();
      top = stack.at(-1);
    }
    if (!top || item.x > top.x + 3) {
      const list = {
        type: item.ordered ? "orderedList" : "bulletList",
        ...(item.ordered ? { attrs: { start: item.start } } : {}),
        content: [],
      };
      const parent = top?.list.content.at(-1);
      if (parent) parent.content = [...(parent.content ?? []), list];
      else out.push(list);
      top = { x: item.x, ordered: item.ordered, list };
      stack.push(top);
    }
    top.list.content.push({ type: "listItem", content: [{ type: "paragraph", content: inline(item.text) }] });
  }
  return out;
}

/** Rebuilds headings, paragraphs, lists and simple tables from where the text stands on the pages. */
export function pdfToDoc(pages: PdfPage[]): TiptapNode {
  const all = pages.flatMap(linesOf);
  const lines = withoutRunningHeads(pages, all, mostCommon(all, (line) => roundSize(line.size)) ?? 10);
  const bodySize = mostCommon(lines, (line) => roundSize(line.size)) ?? 10;
  const bodyFont = mostCommon(
    lines.filter((line) => line.font !== null),
    (line) => line.font,
  );
  const blocks = blocksOf(lines, bodySize, bodyFont);

  const headings = blocks.filter((block) => block.type === "heading");
  const sizes = [...new Set(headings.flatMap((block) => block.size ?? []))].sort((a, b) => b - a);
  // Only a single largest heading at the start is the title; otherwise the sections start at level 2.
  const first = blocks[0];
  const titled =
    first?.type === "heading" &&
    first.size === sizes[0] &&
    first.size !== null &&
    headings.filter((block) => block.size === sizes[0]).length === 1;
  const level = (size: number | null) =>
    Math.min(3, (size === null ? sizes.length : sizes.indexOf(size)) + (titled ? 1 : 2));

  const content: TiptapNode[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i] as Block;
    if (block.type === "item") {
      let end = i;
      while (blocks[end]?.type === "item") end++;
      content.push(...listNodes(blocks.slice(i, end) as Item[]));
      i = end - 1;
    } else if (block.type === "table") content.push(tableNode(block.rows));
    else if (block.type === "heading")
      content.push({
        type: "heading",
        attrs: { level: level(block.size) },
        content: inline(block.text),
      });
    else content.push({ type: "paragraph", content: inline(block.text) });
  }
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}
