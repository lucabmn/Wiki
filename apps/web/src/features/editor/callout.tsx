import { m } from "@octavo/i18n/messages";
import { Menu, MenuRadioGroup, MenuRadioItem } from "@octavo/ui/menu";
import { mergeAttributes, Node } from "@tiptap/core";
import { NodeViewContent, type NodeViewProps, NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import { createElement } from "react";
import { CALLOUT_KINDS, type CalloutKind, calloutKind } from "./callout-kinds.ts";

function CalloutView({ node, updateAttributes, editor }: NodeViewProps) {
  const kind = calloutKind(node.attrs.kind);
  const icon = createElement(CALLOUT_KINDS[kind].icon, { size: 18, weight: "fill" });
  return (
    <NodeViewWrapper as="aside" data-callout={kind}>
      <span data-callout-icon contentEditable={false}>
        {editor.isEditable ? (
          <Menu
            trigger={
              <button
                type="button"
                aria-label={m.editor_callout_kind_aria({ kind })}
                className="callout-kind"
              >
                {icon}
              </button>
            }
          >
            <MenuRadioGroup value={kind} onValueChange={(value) => updateAttributes({ kind: value })}>
              {(Object.keys(CALLOUT_KINDS) as CalloutKind[]).map((k) => (
                <MenuRadioItem key={k} value={k}>
                  {CALLOUT_KINDS[k].label()}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </Menu>
        ) : (
          icon
        )}
      </span>
      <NodeViewContent data-callout-body="" />
    </NodeViewWrapper>
  );
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    callout: {
      /** Wraps the selection in a callout, or turns the callout around it into another kind. */
      setCallout: (kind?: CalloutKind) => ReturnType;
    };
  }
}

/** Info / tip / warning / danger box; Markdown keeps it as a GitHub alert. */
export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      kind: {
        default: "info",
        parseHTML: (el) => calloutKind(el.getAttribute("data-callout")),
        renderHTML: (attrs) => ({ "data-callout": calloutKind(attrs.kind) }),
      },
    };
  },

  parseHTML() {
    return [
      { tag: "aside[data-callout]", contentElement: "[data-callout-body]" },
      { tag: "aside[data-callout]" },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["aside", mergeAttributes(HTMLAttributes), ["div", { "data-callout-body": "" }, 0]];
  },

  addCommands() {
    return {
      setCallout:
        (kind = "info") =>
        ({ commands, editor }) =>
          editor.isActive("callout")
            ? commands.updateAttributes("callout", { kind })
            : commands.wrapIn(this.name, { kind }),
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutView);
  },
});
