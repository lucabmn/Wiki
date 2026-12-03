import type { TiptapNode } from "@octavo/core/markdown";

/**
 * A document without what the editor adds by itself: null attributes, link rel/target defaults and
 * trailing empty paragraphs. Two documents with the same shape are the same page to a reader.
 */
export function docShape(doc: TiptapNode): string {
  const content = [...(doc.content ?? [])];
  while (content.length > 1 && content.at(-1)?.type === "paragraph" && !content.at(-1)?.content?.length)
    content.pop();
  return JSON.stringify({ ...doc, content }, (key, value) => {
    if (value === null) return undefined;
    if (key === "rel" || key === "target") return undefined;
    return value;
  });
}
