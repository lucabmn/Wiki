import type { TiptapNode } from "@octavo/db/schema";
import { invalid } from "./errors.ts";
import { markdownToTiptap, plainText } from "./markdown.ts";

export const EDIT_MODES = [
  "append",
  "prepend",
  "replace",
  "replace_section",
  "insert_after_heading",
  "append_to_section",
] as const;
export type EditMode = (typeof EDIT_MODES)[number];

export type ContentEdit = {
  mode: EditMode;
  markdown: string;
  /** The heading that identifies a section: its text, optionally with `#`s or a path like "Setup > macOS". */
  section?: string | undefined;
};

const SECTION_MODES: ReadonlySet<EditMode> = new Set([
  "replace_section",
  "insert_after_heading",
  "append_to_section",
]);

export const needsSection = (mode: EditMode) => SECTION_MODES.has(mode);

const isEmptyParagraph = (node: TiptapNode | undefined) =>
  node?.type === "paragraph" && !(node.content ?? []).length;

const fold = (text: string) => text.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

type Heading = { index: number; level: number; text: string; path: string[] };

function headingsOf(blocks: TiptapNode[]): Heading[] {
  const out: Heading[] = [];
  const stack: { level: number; text: string }[] = [];
  blocks.forEach((node, index) => {
    if (node.type !== "heading") return;
    const level = Number(node.attrs?.level ?? 1);
    const text = plainText(node).trim();
    while (stack.length && (stack.at(-1)?.level ?? 0) >= level) stack.pop();
    stack.push({ level, text });
    out.push({ index, level, text, path: stack.map((s) => s.text) });
  });
  return out;
}

const describe = (h: Heading) => `${"#".repeat(h.level)} ${h.path.join(" > ")}`;

/** Finds the one heading `section` names. Errors list the page's headings so the caller can retry. */
function findHeading(blocks: TiptapNode[], section: string): Heading {
  const headings = headingsOf(blocks);
  const wanted = section
    .replace(/^\s*#{1,6}\s+/, "")
    .split(/\s+(?:>|›)\s+/)
    .map(fold)
    .filter(Boolean);
  if (!wanted.length) throw invalid("edit.section_missing", "Name the section by its heading text.");
  const matches = headings.filter((h) => {
    const tail = h.path.slice(-wanted.length).map(fold);
    return tail.length === wanted.length && tail.every((t, i) => t === wanted[i]);
  });
  const outline = headings.length
    ? `Headings on this page:\n${headings.map((h) => `- ${describe(h)}`).join("\n")}`
    : "This page has no headings; use append, prepend or replace instead.";
  if (!matches.length)
    throw invalid("edit.section_not_found", `No heading "${section}" on this page. ${outline}`);
  if (matches.length > 1) {
    throw invalid(
      "edit.section_ambiguous",
      `"${section}" matches ${matches.length} headings. Give the path to the one you mean, e.g. "${matches[0]?.path.join(" > ")}". ${outline}`,
    );
  }
  return matches[0] as Heading;
}

/** Index after the last block of the section that starts at `heading` (subsections included). */
function sectionEnd(blocks: TiptapNode[], heading: Heading): number {
  for (let i = heading.index + 1; i < blocks.length; i++) {
    const node = blocks[i] as TiptapNode;
    if (node.type === "heading" && Number(node.attrs?.level ?? 1) <= heading.level) return i;
  }
  return blocks.length;
}

function trimTrailingEmpty(blocks: TiptapNode[]): TiptapNode[] {
  const out = [...blocks];
  while (out.length && isEmptyParagraph(out.at(-1))) out.pop();
  return out;
}

/**
 * Applies a Markdown edit to a stored document. Only the addressed range is rebuilt from Markdown; every
 * other block is kept as the identical node (images with their sizes, tables, colours, attachments).
 *
 * Sections run from a heading to the next heading of the same or a higher level. `replace_section` keeps the
 * heading unless the new Markdown starts with a heading of the same level, which then replaces it.
 */
export function applyContentEdit(doc: TiptapNode, edit: ContentEdit): TiptapNode {
  const incoming = markdownToTiptap(edit.markdown).content ?? [];
  const blocks = doc.content ?? [];
  const result = (content: TiptapNode[]): TiptapNode => ({
    ...doc,
    type: "doc",
    content: content.length ? content : [{ type: "paragraph" }],
  });
  const added = incoming.filter((n) => !isEmptyParagraph(n));

  switch (edit.mode) {
    case "replace":
      return result(incoming);
    case "append":
      return result([...trimTrailingEmpty(blocks), ...added]);
    case "prepend":
      return result([...added, ...(blocks.every(isEmptyParagraph) ? [] : blocks)]);
    default:
      break;
  }

  if (!edit.section?.trim())
    throw invalid(
      "edit.section_required",
      `Mode "${edit.mode}" needs the heading of the section in \`section\`.`,
    );
  const heading = findHeading(blocks, edit.section);
  const end = sectionEnd(blocks, heading);
  const before = blocks.slice(0, heading.index + 1);
  const body = blocks.slice(heading.index + 1, end);
  const after = blocks.slice(end);

  if (edit.mode === "insert_after_heading") return result([...before, ...added, ...body, ...after]);
  if (edit.mode === "append_to_section")
    return result([...before, ...trimTrailingEmpty(body), ...added, ...after]);

  const first = added[0];
  const replacesHeading = first?.type === "heading" && Number(first.attrs?.level ?? 1) === heading.level;
  return result(
    replacesHeading
      ? [...blocks.slice(0, heading.index), ...added, ...after]
      : [...before, ...added, ...after],
  );
}
