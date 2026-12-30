import { dayOfHref, personOfHref } from "@octavo/core/chips";
import type { TiptapNode } from "@octavo/core/markdown";

/*
 * Pages store people and dates as links; the editor shows them as one unbreakable node. These two functions
 * convert at the border: what is loaded or pasted, and what is saved.
 */

export type ChipKind = "person" | "date";

export const chipKind = (href: unknown): ChipKind | null =>
  personOfHref(href) ? "person" : dayOfHref(href) ? "date" : null;

/** Nodes that hold nothing but text. */
const TEXT_ONLY = new Set(["codeBlock", "detailsSummary"]);

const linkOf = (node: TiptapNode) => node.marks?.find((mark) => mark.type === "link")?.attrs?.href;

export function linksToChips(node: TiptapNode): TiptapNode {
  if (!node.content || TEXT_ONLY.has(node.type)) return node;
  const content: TiptapNode[] = [];
  /** The chip made from the previous child: a link with mixed formatting arrives in several pieces. */
  let open: { href: string; attrs: { href: string; label: string } } | undefined;
  for (const child of node.content) {
    const href = child.type === "text" ? linkOf(child) : undefined;
    if (typeof href !== "string" || !chipKind(href)) {
      open = undefined;
      content.push(linksToChips(child));
      continue;
    }
    if (open?.href === href) {
      open.attrs.label += child.text ?? "";
      continue;
    }
    const marks = child.marks?.filter((mark) => mark.type !== "link") ?? [];
    const attrs = { href: href.trim(), label: child.text ?? "" };
    content.push({ type: "chip", attrs, ...(marks.length ? { marks } : {}) });
    open = { href, attrs };
  }
  return { ...node, content };
}

const str = (value: unknown) => (typeof value === "string" ? value : "");

export function chipsToLinks(node: TiptapNode): TiptapNode {
  if (node.type === "chip") {
    const marks = node.marks?.filter((mark) => mark.type !== "link") ?? [];
    return {
      type: "text",
      text: str(node.attrs?.label) || "@",
      marks: [{ type: "link", attrs: { href: str(node.attrs?.href) } }, ...marks],
    };
  }
  return node.content ? { ...node, content: node.content.map(chipsToLinks) } : node;
}
