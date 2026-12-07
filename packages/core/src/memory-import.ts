import { isMemoryKind, type MemoryKind } from "./memory-kinds.ts";
import { normalizeTags } from "./memory-options.ts";

/*
 * Turns memory exported or copied from other assistants into candidate entries, deterministically and
 * without a model: ChatGPT "saved memories" pasted as lines or bullets, Claude's memory summary (sections
 * of paragraphs), any Markdown list, and JSON (strings, or objects with title and content). Pure: nothing
 * is stored here.
 */

export type ImportFormat = "json" | "list" | "paragraphs" | "lines";

export type ParsedMemory = {
  title: string;
  /** Markdown, as written in the source (nested bullets kept). */
  content: string;
  /** From JSON (`kind`, `type`) when it names a memory kind. */
  kind: MemoryKind | null;
  /** From JSON tags, or the section heading the entry stood under. */
  tags: string[];
  /** The heading the entry stood under, if any. */
  section: string | null;
};

export type ParsedImport = { format: ImportFormat; entries: ParsedMemory[] };

const TITLE_CHARS = 80;
/** Lines copied along with a list from an assistant's settings screen, never memories themselves. */
const NOISE =
  /^(?:delete|löschen|entfernen|remove|edit|bearbeiten|manage memor(?:y|ies)|saved memories|gespeicherte erinnerungen|memory updated|erinnerung aktualisiert|memory full|speicher voll)$/i;
/** UI words are short; longer lines are never checked. */
const isNoise = (text: string) => text.length <= 60 && NOISE.test(plain(text));
/** "Here is what I remember about you:", "Das weiß ich über dich:": an introduction, not an entry. */
const INTRO = /^.{0,120}:$/;

/** A short intro ("Work:", "Arbeit & Team:") names a section; a sentence-like one is dropped. */
function introSection(line: string): string | null {
  const label = plain(line).replace(/:$/, "").trim();
  return label && label.length <= 32 && label.split(" ").length <= 4 ? label : null;
}

/*
 * Input can be 400,000 characters of anything, so every pattern here is linear: anchored at the start,
 * applied to lines trimmed in code (no `\s*$` tails), with bounded classes, and `plain` only ever sees
 * text cut to `PLAIN_CHARS`.
 */
const BULLET = /^(\s*)(?:[-*+•·–—]|\d{1,3}[.)])\s+(\S.*)$/;
const EMPTY_BULLET = /^\s*(?:[-*+•·–—]|\d{1,3}[.)])$/;
const ATX_HEADING = /^#{1,6}\s/;
const BOLD_HEADING = /^(?:\*\*|__)([^*_\n]{1,80})(?:\*\*|__):?$/;
/** Longer lines are text, never headings. */
const HEADING_CHARS = 300;
/** `plain` works on at most this much; titles and labels need far less. */
const PLAIN_CHARS = 2_000;

const plain = (line: string) =>
  line
    .slice(0, PLAIN_CHARS)
    .replace(/!?\[([^\]\n]{0,300})\]\([^)\s]{0,1000}\)/g, "$1")
    .replace(/\[\[([^\]|\n]{0,300})(?:\|[^\]\n]{0,300})?\]\]/g, "$1")
    .replace(/<[^<>\n]{1,200}>/g, "")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/^\s*(?:#{1,6}\s+|[-*+•·–—]\s+|\d{1,3}[.)]\s+|>\s*)/, "")
    .replace(/\s+/g, " ")
    .trim();

/** Whether anything readable is left; linear on any input. */
const hasText = (text: string) => /[\p{L}\p{N}]/u.test(text);

/** Drops these characters from the end, in a loop instead of a backtracking `[…]+$`. */
function trimEndOf(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && (chars.includes(text[end - 1] as string) || /\s/.test(text[end - 1] as string))) end--;
  return text.slice(0, end);
}

/** A subject the source repeats in every entry; titles read better without it. */
const SUBJECT =
  /^(?:the user|user|der nutzer|die nutzerin|der benutzer|die benutzerin|nutzer|benutzer)\s+(?=\p{Ll})/iu;
const ABBREVIATION =
  /(?:\b(?:z|d|u|e|i|bzw|ca|etc|vgl|evtl|ggf|inkl|usw|Nr|Dr|Mr|Mrs|Ms|vs|approx)\.|\b[a-z]\.[a-z]\.)$/i;

/**
 * A short title from an entry's text: its first sentence (or line), without Markdown, a repeated subject
 * ("User prefers…" → "Prefers…") or end punctuation, cut at a word to 80 characters.
 */
export function deriveTitle(content: string): string {
  let first = "";
  for (const line of content.split("\n")) {
    first = plain(line);
    if (first) break;
  }
  let sentence = first;
  // `first` is at most PLAIN_CHARS long; the abbreviation check looks at the last few characters only.
  const end = /[.!?;](?=\s\S)/g;
  for (let m = end.exec(first); m; m = end.exec(first)) {
    const head = first.slice(0, m.index + 1);
    if (head.length < 12 || ABBREVIATION.test(head.slice(-12))) continue;
    sentence = first.slice(0, m.index);
    break;
  }
  let title = trimEndOf(sentence.replace(SUBJECT, ""), ".!?;:,").trim();
  if (title.length > TITLE_CHARS) {
    const cut = title.slice(0, TITLE_CHARS);
    const space = cut.lastIndexOf(" ");
    title = `${(space > TITLE_CHARS / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.–-]+$/, "")} …`;
  }
  return title ? title.charAt(0).toLocaleUpperCase("de") + title.slice(1) : "";
}

const entryOf = (
  content: string,
  section: string | null,
  extra: Partial<ParsedMemory> = {},
): ParsedMemory => {
  const text = content.trim();
  return {
    title: extra.title?.trim() || deriveTitle(text),
    content: text,
    kind: extra.kind ?? null,
    tags: extra.tags ?? (section ? normalizeTags([section]) : []),
    section,
  };
};

// JSON ---------------------------------------------------------------------------------------------------

const CONTENT_KEYS = ["content", "text", "memory", "value", "body", "description", "note", "fact", "summary"];
const TITLE_KEYS = ["title", "name", "heading", "subject", "key", "label"];
const LIST_KEYS = ["memories", "memory", "entries", "items", "facts", "notes", "data", "results"];

const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const pick = (o: Record<string, unknown>, keys: string[]) => {
  for (const key of Object.keys(o))
    if (keys.includes(key.toLowerCase()) && str(o[key]).trim()) return str(o[key]);
  return "";
};

function jsonEntry(value: unknown): ParsedMemory | null {
  if (typeof value === "string") return value.trim() ? entryOf(value, null) : null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  const content = pick(o, CONTENT_KEYS);
  const title = pick(o, TITLE_KEYS);
  if (!content.trim() && !title.trim()) return null;
  const rawKind = str(o.kind ?? o.type).toLowerCase();
  const rawTags = o.tags ?? o.labels ?? o.category;
  const tags = normalizeTags(
    Array.isArray(rawTags) ? rawTags.map(str) : typeof rawTags === "string" ? rawTags.split(/[,;]/) : [],
  );
  return entryOf(content || title, null, {
    title: content ? title : "",
    kind: isMemoryKind(rawKind) ? rawKind : null,
    tags,
  });
}

function parseJson(input: string): ParsedMemory[] | null {
  let data: unknown;
  try {
    data = JSON.parse(input);
  } catch {
    return null;
  }
  let list: unknown[] | null = Array.isArray(data) ? data : null;
  if (!list && data && typeof data === "object") {
    const o = data as Record<string, unknown>;
    const key = Object.keys(o).find((k) => LIST_KEYS.includes(k.toLowerCase()) && Array.isArray(o[k]));
    if (key) list = o[key] as unknown[];
    // `{ "Role": "Product manager", … }`: one entry per key.
    else if (Object.values(o).every((v) => typeof v === "string")) {
      return Object.entries(o)
        .filter(([, v]) => str(v).trim())
        .map(([k, v]) => entryOf(`${k}: ${str(v)}`, null, { title: k }));
    }
  }
  if (!list) return null;
  return list.flatMap((item) => jsonEntry(item) ?? []);
}

// Text ---------------------------------------------------------------------------------------------------

/** `## Title ##` or a line that is only `**Title**`: the section name. Long lines are never headings. */
function headingOf(raw: string): string | null {
  const line = raw.trim();
  if (!line || line.length > HEADING_CHARS) return null;
  let text: string | null = null;
  // At most three spaces of indent, as in Markdown.
  if (ATX_HEADING.test(line) && raw.length - raw.trimStart().length <= 3) {
    text = trimEndOf(line.replace(/^#{1,6}/, ""), "#").trim();
  } else {
    text = BOLD_HEADING.exec(line)?.[1] ?? null;
  }
  return text ? plain(text).replace(/:$/, "") || null : null;
}

const indentOf = (line: string) => (/^\s*/.exec(line)?.[0] ?? "").replace(/\t/g, "  ").length;

/**
 * Markdown lists: one entry per top-level item; nested items and continuation lines stay with it. Text
 * standing on its own between lists is an entry too; a line ending in a colon introduces a section.
 */
function parseList(lines: string[]): ParsedMemory[] {
  const out: ParsedMemory[] = [];
  let section: string | null = null;
  let current: { lines: string[]; indent: number; section: string | null } | null = null;
  let gap = false;
  const flush = () => {
    if (current) {
      const content = current.lines.join("\n");
      if (hasText(content)) out.push(entryOf(content, current.section));
    }
    current = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      gap = true;
      continue;
    }
    const wasGap = gap;
    gap = false;
    const heading = headingOf(line);
    if (heading) {
      flush();
      section = heading;
      continue;
    }
    const indent = indentOf(line);
    // An empty item ("- ") is nothing to import; at the same level it also ends the item above.
    if (EMPTY_BULLET.test(line)) {
      if (!current || indent <= current.indent) flush();
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet && (!current || indent <= current.indent)) {
      flush();
      if (isNoise(bullet[2] ?? "")) continue;
      current = { lines: [bullet[2] ?? ""], indent, section };
      continue;
    }
    if (current && !(wasGap && indent <= current.indent)) {
      // Nested items and wrapped lines belong to the item above, re-indented under it.
      const nested = line.slice(Math.min(indent, current.indent + 2));
      current.lines.push(bullet ? `  ${nested.trimStart()}` : nested.trim());
      continue;
    }
    flush();
    const text = line.trim();
    if (isNoise(text)) continue;
    if (INTRO.test(text)) {
      section = introSection(text) ?? section;
      continue;
    }
    current = { lines: [text], indent, section };
  }
  flush();
  return out;
}

/**
 * Text without list markers: paragraphs separated by blank lines are entries; a block of single lines
 * (as copied from a settings screen) is one entry per line. Headings set the section.
 */
function parseText(lines: string[]): { format: ImportFormat; entries: ParsedMemory[] } {
  const blocks: Array<{ lines: string[]; section: string | null }> = [];
  let section: string | null = null;
  let block: string[] = [];
  const flush = () => {
    // A line ending in a colon on its own introduces what follows.
    if (block.length === 1 && INTRO.test(block[0] ?? "")) section = introSection(block[0] ?? "") ?? section;
    else if (block.length) blocks.push({ lines: block, section });
    block = [];
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const heading = headingOf(line);
    if (heading) {
      flush();
      section = heading;
      continue;
    }
    if (isNoise(line)) continue;
    block.push(line);
  }
  flush();
  const entries: ParsedMemory[] = [];
  let lineMode = false;
  for (const b of blocks) {
    const body = b.lines.filter((l, i) => !(i === 0 && b.lines.length > 1 && INTRO.test(l)));
    const blockSection =
      body.length < b.lines.length ? (introSection(b.lines[0] ?? "") ?? b.section) : b.section;
    // Lines that each end a sentence: a list pasted without markers (ChatGPT's settings screen), one entry
    // per line. Two such lines in a text of paragraphs are more likely a short paragraph.
    const split = body.length > 1 && looksLikeLines(body) && (body.length >= 3 || blocks.length === 1);
    lineMode ||= split;
    if (split) for (const l of body) entries.push(entryOf(l, blockSection));
    else if (body.length) entries.push(entryOf(body.join("\n"), blockSection));
  }
  return { format: lineMode ? "lines" : "paragraphs", entries: entries.filter((e) => hasText(e.content)) };
}

/** Lines that each read as a statement of their own (ChatGPT's list), not a wrapped paragraph. */
function looksLikeLines(lines: string[]): boolean {
  const ends = lines.filter((l) => /[.!?)]$/.test(l)).length;
  const starts = lines.filter((l) => /^[\p{Lu}\d"„“]/u.test(l)).length;
  return ends >= lines.length - 1 && starts >= lines.length - 1;
}

/** Parses pasted or uploaded memory into candidate entries (no limit here; callers cap the count). */
export function parseMemoryImport(input: string): ParsedImport {
  const text = input
    .replace(/^\uFEFF/, "")
    .replace(/[\u200B-\u200D\u2060]/g, "")
    .replace(/\r\n?/g, "\n");
  const trimmed = text.trim();
  if (!trimmed) return { format: "lines", entries: [] };
  if (/^[[{]/.test(trimmed)) {
    const json = parseJson(trimmed);
    if (json) return { format: "json", entries: json.filter((e) => hasText(e.content)) };
  }
  const lines = text.split("\n");
  // A list when list items make up the text; a stray "1. …" inside prose does not make one.
  const bullets = lines.filter((l) => BULLET.test(l)).length;
  const content = lines.filter((l) => l.trim() && !headingOf(l)).length;
  if (bullets >= 2 || (bullets === 1 && content === 1)) return { format: "list", entries: parseList(lines) };
  return parseText(lines);
}
