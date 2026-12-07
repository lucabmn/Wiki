/**
 * Readable diffs of two Markdown texts for the Inbox: blocks (headings, paragraphs, list items, table rows,
 * code) are matched first, then changed blocks are compared word by word. Display text has the Markdown
 * syntax removed, because the people approving do not read Markdown.
 */

import { m } from "@octavo/i18n/messages";

export type BlockKind = "heading" | "paragraph" | "item" | "task" | "quote" | "code" | "row" | "rule";

export type Block = {
  kind: BlockKind;
  /** Heading level, list nesting depth, or 0. */
  level: number;
  /** Ordered list number or task state, for display. */
  marker?: string;
  /** Source text; blocks are equal when this is equal. */
  raw: string;
  /** Text to show and to diff word by word. */
  text: string;
};

export type WordPart = { type: "same" | "add" | "del"; text: string };

export type DiffRow =
  | { type: "same"; block: Block }
  | { type: "add"; block: Block }
  | { type: "del"; block: Block }
  | { type: "change"; before: Block; after: Block; words: WordPart[] };

const LIST = /^(\s*)([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?(.*)$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;
const CALLOUT = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|INFO|DANGER)\]\s*$/i;

/** Removes inline Markdown and the HTML marks the editor writes, keeping the visible words. */
export function inlineText(markdown: string): string {
  // Escaped characters are set aside first so they never count as syntax.
  const escaped: string[] = [];
  return markdown
    .replace(/\\([\\`*_{}[\]()#+\-.!|=~<>])/g, (_, c: string) => `${escaped.push(c) - 1}`)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt: string) => (alt ? `[${alt}]` : m.inbox_diff_image()))
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/g, "$1")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, title: string, label?: string) => label ?? title)
    .replace(/<\/?(?:span|mark|u|sub|sup|br)[^>]*>/gi, "")
    .replace(/(\*\*|__|~~|==)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*/g, "$1$2")
    .replace(/(^|[^\w])_(?=\S)([^_]*?\S)_(?![\w])/g, "$1$2")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\d+)/g, (_, i: string) => escaped[Number(i)] ?? "")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

/** Splits Markdown into display blocks. Every list item and table row is a block of its own. */
export function toBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (!paragraph.length) return;
    const raw = paragraph.join("\n");
    blocks.push({ kind: "paragraph", level: 0, raw, text: inlineText(raw) });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (!line.trim()) {
      flush();
      continue;
    }
    if (FENCE.test(line)) {
      flush();
      const fence = line.trim().slice(0, 3);
      const body: string[] = [line];
      while (++i < lines.length) {
        body.push(lines[i] ?? "");
        if ((lines[i] ?? "").trim().startsWith(fence)) break;
      }
      const code = body.slice(1, body.at(-1)?.trim().startsWith(fence) ? -1 : undefined).join("\n");
      blocks.push({ kind: "code", level: 0, raw: body.join("\n"), text: code });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      blocks.push({
        kind: "heading",
        level: heading[1]?.length ?? 1,
        raw: line,
        text: inlineText(heading[2] ?? ""),
      });
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      blocks.push({ kind: "rule", level: 0, raw: line, text: "" });
      continue;
    }
    if (line.trimStart().startsWith("|")) {
      flush();
      // The header separator row carries no words.
      if (/^\s*\|?[\s:|-]+\|?\s*$/.test(line)) continue;
      const cells = line
        .trim()
        .replace(/^\||\|$/g, "")
        .split(/(?<!\\)\|/)
        .map((c) => inlineText(c.trim()));
      blocks.push({ kind: "row", level: 0, raw: line, text: cells.join("  ·  ") });
      continue;
    }
    if (line.trimStart().startsWith(">")) {
      flush();
      const quoted: string[] = [];
      for (; i < lines.length && (lines[i] ?? "").trimStart().startsWith(">"); i++) {
        quoted.push((lines[i] ?? "").trimStart().replace(/^>\s?/, ""));
      }
      i--;
      const first = quoted[0] ?? "";
      const callout = CALLOUT.exec(first.trim());
      const body = callout ? quoted.slice(1) : quoted;
      const quote = inlineText(body.join("\n"));
      blocks.push({
        kind: "quote",
        level: 0,
        raw: quoted.join("\n"),
        // A callout reads as "Note: …", like its heading on the page.
        text: callout?.[1] ? m.inbox_diff_callout({ kind: callout[1].toLowerCase(), text: quote }) : quote,
      });
      continue;
    }
    const item = LIST.exec(line);
    if (item) {
      flush();
      const indent = (item[1] ?? "").replace(/\t/g, "  ").length;
      const raw: string[] = [line];
      // Continuation lines are indented under the item.
      while (i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1] ?? "") && !LIST.test(lines[i + 1] ?? "")) {
        raw.push(lines[++i] ?? "");
      }
      const marker = item[2] ?? "-";
      const task = item[3];
      const rest = [item[4] ?? "", ...raw.slice(1).map((l) => l.trim())].join("\n");
      blocks.push({
        kind: task ? "task" : "item",
        level: Math.floor(indent / 2),
        ...(task ? { marker: /x/i.test(task) ? "done" : "open" } : /\d/.test(marker) ? { marker } : {}),
        raw: raw.join("\n"),
        text: inlineText(rest),
      });
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return blocks;
}

type Op<T> = { type: "same" | "add" | "del"; item: T };

/** Longest-common-subsequence diff; very large inputs fall back to "all removed, all added". */
export function diffSequence<T>(a: T[], b: T[], equal: (x: T, y: T) => boolean): Op<T>[] {
  let start = 0;
  while (start < a.length && start < b.length && equal(a[start] as T, b[start] as T)) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && equal(a[endA - 1] as T, b[endB - 1] as T)) {
    endA--;
    endB--;
  }
  const head: Op<T>[] = a.slice(0, start).map((item) => ({ type: "same", item }));
  const tail: Op<T>[] = a.slice(endA).map((item) => ({ type: "same", item }));
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  const n = x.length;
  const m = y.length;
  if (!n || !m || (n + 1) * (m + 1) > 4_000_000) {
    return [
      ...head,
      ...x.map((item) => ({ type: "del" as const, item })),
      ...y.map((item) => ({ type: "add" as const, item })),
      ...tail,
    ];
  }
  const w = m + 1;
  const table = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * w + j] = equal(x[i] as T, y[j] as T)
        ? (table[(i + 1) * w + j + 1] ?? 0) + 1
        : Math.max(table[(i + 1) * w + j] ?? 0, table[i * w + j + 1] ?? 0);
    }
  }
  const mid: Op<T>[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (equal(x[i] as T, y[j] as T)) {
      mid.push({ type: "same", item: x[i] as T });
      i++;
      j++;
    } else if ((table[(i + 1) * w + j] ?? 0) >= (table[i * w + j + 1] ?? 0)) {
      mid.push({ type: "del", item: x[i++] as T });
    } else {
      mid.push({ type: "add", item: y[j++] as T });
    }
  }
  while (i < n) mid.push({ type: "del", item: x[i++] as T });
  while (j < m) mid.push({ type: "add", item: y[j++] as T });
  return [...head, ...mid, ...tail];
}

const WORD = /\s+|[\p{L}\p{N}_'’-]+|[^\s\p{L}\p{N}_]/gu;

/** Word-level diff; runs of the same type are merged. Whitespace between two changes joins them. */
export function diffWords(before: string, after: string): WordPart[] {
  const ops = diffSequence(before.match(WORD) ?? [], after.match(WORD) ?? [], (p, q) => p === q);
  const parts: WordPart[] = [];
  for (const op of ops) {
    const last = parts.at(-1);
    if (last?.type === op.type) last.text += op.item;
    else parts.push({ type: op.type, text: op.item });
  }
  // Inside one change, deletions come first, and single spaces between changed words join the change.
  const out: WordPart[] = [];
  let run: { del: string; add: string } | null = null;
  const flush = () => {
    if (!run) return;
    if (run.del.trim()) out.push({ type: "del", text: run.del });
    if (run.add.trim()) out.push({ type: "add", text: run.add });
    run = null;
  };
  parts.forEach((part, k) => {
    if (part.type === "same") {
      const next = parts[k + 1];
      if (run && !part.text.trim() && next && next.type !== "same") {
        run.del += part.text;
        run.add += part.text;
        return;
      }
      flush();
      out.push(part);
      return;
    }
    run ??= { del: "", add: "" };
    run[part.type] += part.text;
  });
  flush();
  return out;
}

const wordsOf = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

/** Share of words two texts have in common (0..1). */
export function similarity(a: string, b: string): number {
  const x = wordsOf(a);
  const y = wordsOf(b);
  if (!x.size && !y.size) return 1;
  let common = 0;
  for (const w of x) if (y.has(w)) common++;
  return (2 * common) / (x.size + y.size);
}

/** Block diff of two Markdown texts; a removed block followed by a similar added one becomes a change. */
export function diffMarkdown(before: string, after: string): DiffRow[] {
  const ops = diffSequence(toBlocks(before), toBlocks(after), (p, q) => p.raw === q.raw);
  const rows: DiffRow[] = [];
  for (let k = 0; k < ops.length;) {
    const op = ops[k] as Op<Block>;
    if (op.type === "same") {
      rows.push({ type: "same", block: op.item });
      k++;
      continue;
    }
    const dels: Block[] = [];
    const adds: Block[] = [];
    while (k < ops.length && ops[k]?.type !== "same") {
      const o = ops[k++] as Op<Block>;
      (o.type === "del" ? dels : adds).push(o.item);
    }
    // Pair removed and added blocks in order when they are the same kind and alike.
    let d = 0;
    let a = 0;
    while (d < dels.length || a < adds.length) {
      const del = dels[d];
      const add = adds[a];
      if (del && add && del.kind === add.kind && similarity(del.text, add.text) >= 0.4) {
        rows.push({ type: "change", before: del, after: add, words: diffWords(del.text, add.text) });
        d++;
        a++;
      } else if (del && (!add || dels.length - d >= adds.length - a)) {
        rows.push({ type: "del", block: del });
        d++;
      } else if (add) {
        rows.push({ type: "add", block: add });
        a++;
      }
    }
  }
  return rows;
}

export type DiffStats = { added: number; removed: number; changed: number };

export function diffStats(rows: DiffRow[]): DiffStats {
  const stats = { added: 0, removed: 0, changed: 0 };
  for (const row of rows) {
    if (row.type === "add") stats.added++;
    else if (row.type === "del") stats.removed++;
    else if (row.type === "change") stats.changed++;
  }
  return stats;
}

export type Segment = { type: "rows"; rows: DiffRow[] } | { type: "collapsed"; rows: DiffRow[] };

/** Keeps `context` unchanged blocks around each change and folds longer unchanged runs. */
export function withContext(rows: DiffRow[], context = 1): Segment[] {
  const near = rows.map(() => false);
  rows.forEach((row, i) => {
    if (row.type === "same") return;
    for (let k = Math.max(0, i - context); k <= Math.min(rows.length - 1, i + context); k++) near[k] = true;
  });
  const segments: Segment[] = [];
  let i = 0;
  while (i < rows.length) {
    const keep = near[i] || rows[i]?.type !== "same";
    let j = i;
    while (j < rows.length && (near[j] || rows[j]?.type !== "same") === keep) j++;
    const slice = rows.slice(i, j);
    // Folding a single block saves nothing.
    segments.push({ type: keep || slice.length < 2 ? "rows" : "collapsed", rows: slice });
    i = j;
  }
  return segments;
}
