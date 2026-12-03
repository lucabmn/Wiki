import { imageAlign, imageSize } from "@octavo/core/markdown";
import { mergeAttributes, Node } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { ImageView } from "./image-view.tsx";

const intOrNull = (value: string | null) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * Block image. `width`/`height` are the intrinsic pixels (they reserve space before the image loads),
 * `size` is the display width in percent of the column, `align` moves a narrower image to the left or
 * right edge, `title` doubles as the caption.
 * `uploadId` only exists while the file is still uploading and is never saved.
 */
export const ImageNode = Node.create({
  name: "image",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      src: { default: null },
      alt: { default: null },
      title: { default: null },
      fileId: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-file-id"),
        renderHTML: (attrs) => (attrs.fileId ? { "data-file-id": attrs.fileId } : {}),
      },
      width: { default: null, parseHTML: (el) => intOrNull(el.getAttribute("width")) },
      height: { default: null, parseHTML: (el) => intOrNull(el.getAttribute("height")) },
      size: {
        default: null,
        parseHTML: (el) => imageSize(el.getAttribute("data-size")),
        renderHTML: (attrs) => (attrs.size ? { "data-size": attrs.size } : {}),
      },
      align: {
        default: null,
        parseHTML: (el) => imageAlign(el.getAttribute("data-align")),
        renderHTML: (attrs) => (attrs.align ? { "data-align": attrs.align } : {}),
      },
      uploadId: { default: null, rendered: false, keepOnSplit: false },
    };
  },

  parseHTML() {
    // Only our own files; external images would be blocked by the CSP and break later.
    return [{ tag: "img[src^='/api/files/']" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["img", mergeAttributes(HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ImageView);
  },
});
