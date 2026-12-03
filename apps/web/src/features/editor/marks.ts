import { highlightColor, textColor } from "@octavo/core/markdown";
import { Mark, mergeAttributes } from "@tiptap/core";
import Highlight from "@tiptap/extension-highlight";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    textColor: {
      /** Colours the selection with a named colour; the theme picks the shade. */
      setTextColor: (color: string) => ReturnType;
      unsetTextColor: () => ReturnType;
    };
  }
}

/**
 * Named text colour (`<span data-color="red">`). Pasted inline colours never match, so foreign
 * colours are dropped on paste instead of carrying hex values into the page.
 */
export const TextColor = Mark.create({
  name: "textColor",

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el) => textColor(el.getAttribute("data-color")),
        renderHTML: (attrs) => (attrs.color ? { "data-color": attrs.color } : {}),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: "span[data-color]",
        getAttrs: (el) => (textColor(el.getAttribute("data-color")) ? null : false),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes), 0];
  },

  addCommands() {
    return {
      setTextColor:
        (color) =>
        ({ commands }) =>
          textColor(color) ? commands.setMark(this.name, { color }) : commands.unsetMark(this.name),
      unsetTextColor:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name, { extendEmptyMarkRange: true }),
    };
  },
});

/** Highlighter with named colours; yellow (the default) carries no attribute, like `==marker==`. */
export const ColorHighlight = Highlight.extend({
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el) => highlightColor(el.getAttribute("data-color")),
        renderHTML: (attrs) => (highlightColor(attrs.color) ? { "data-color": attrs.color } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: "mark" }];
  },
}).configure({ multicolor: true });
