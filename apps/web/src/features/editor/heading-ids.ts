import { outlineOf, type TiptapNode } from "@octavo/core/markdown";
import { Extension } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

function build(doc: PmNode): DecorationSet {
  const headings: { pos: number; node: PmNode }[] = [];
  doc.forEach((node, pos) => {
    if (node.type.name === "heading") headings.push({ pos, node });
  });
  // Same ids as the read view: outlineOf over the top-level headings.
  const outline = outlineOf({
    type: "doc",
    content: headings.map(({ node }): TiptapNode => ({
      type: "heading",
      attrs: { level: node.attrs.level },
      content: node.textContent ? [{ type: "text", text: node.textContent }] : [],
    })),
  });
  return DecorationSet.create(
    doc,
    headings.map(({ pos, node }, i) =>
      Decoration.node(pos, pos + node.nodeSize, { id: outline[i]?.id ?? "" }),
    ),
  );
}

/** Gives editor headings the same anchor ids as the read view, so the outline works while editing. */
export const HeadingIds = Extension.create({
  name: "headingIds",
  addProseMirrorPlugins() {
    const key = new PluginKey<DecorationSet>("headingIds");
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, state) => build(state.doc),
          apply: (tr, old) => (tr.docChanged ? build(tr.doc) : old),
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ];
  },
});
