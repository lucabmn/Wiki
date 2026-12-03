import { type Editor, Extension } from "@tiptap/core";
import type { Node as PmNode, ResolvedPos } from "@tiptap/pm/model";
import {
  type EditorState,
  NodeSelection,
  type Selection,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import { requestEditorUi } from "./ui-events.ts";

/** Starts dragging a whole block from outside the text (the handle), as ProseMirror's own drags do. */
export function startBlockDrag(editor: Editor, target: BlockTarget, data: DataTransfer) {
  const { view } = editor;
  const selection = NodeSelection.create(view.state.doc, target.pos);
  view.dispatch(view.state.tr.setSelection(selection));
  const slice = selection.content();
  const { dom, text } = view.serializeForClipboard(slice);
  data.clearData();
  data.setData("text/html", dom.innerHTML);
  data.setData("text/plain", text);
  data.effectAllowed = "copyMove";
  const block = view.nodeDOM(target.pos);
  if (block instanceof HTMLElement) data.setDragImage(block, 0, 0);
  view.dragging = { slice, move: true };
}

/** A block people can grab: a list item, or a top-level node. */
export type BlockTarget = { pos: number; node: PmNode };

const ITEMS = new Set(["listItem", "taskItem"]);

/** The block around a resolved position: the innermost list item, otherwise the top-level node. */
export function blockAround($pos: ResolvedPos): BlockTarget | null {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (ITEMS.has(node.type.name)) return { pos: $pos.before(depth), node };
  }
  if ($pos.depth >= 1) return { pos: $pos.before(1), node: $pos.node(1) };
  // Between top-level blocks (an atom such as an image is selected): the node after the position.
  const after = $pos.nodeAfter;
  return after ? { pos: $pos.pos, node: after } : null;
}

export function selectedBlock(state: EditorState): BlockTarget | null {
  const sel = state.selection;
  if (sel instanceof NodeSelection && (sel.$from.depth === 0 || ITEMS.has(sel.node.type.name)))
    return { pos: sel.from, node: sel.node };
  return blockAround(sel.$from);
}

/** Re-creates the selection at the same offset inside a block that moved from `from` to `to`. */
function carrySelection(tr: Transaction, sel: Selection, from: number, to: number, size: number) {
  const inside = sel.from >= from && sel.to <= from + size;
  if (!inside) return;
  if (sel instanceof NodeSelection) {
    tr.setSelection(NodeSelection.create(tr.doc, to + (sel.from - from)));
    return;
  }
  const map = (p: number) => Math.min(to + (p - from), tr.doc.content.size);
  tr.setSelection(TextSelection.between(tr.doc.resolve(map(sel.anchor)), tr.doc.resolve(map(sel.head))));
}

/** Moves a block one place up or down among its siblings; the cursor moves with it. */
export function moveBlock(editor: Editor, target: BlockTarget, direction: -1 | 1): boolean {
  const { state } = editor;
  const $pos = state.doc.resolve(target.pos);
  const parent = $pos.parent;
  const index = $pos.index();
  const sibling =
    direction < 0
      ? index > 0
        ? parent.child(index - 1)
        : null
      : index < parent.childCount - 1
        ? parent.child(index + 1)
        : null;
  if (!sibling) return false;
  const size = target.node.nodeSize;
  const tr = state.tr.delete(target.pos, target.pos + size);
  const to = direction < 0 ? target.pos - sibling.nodeSize : target.pos + sibling.nodeSize;
  tr.insert(to, target.node);
  carrySelection(tr, state.selection, target.pos, to, size);
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

export function duplicateBlock(editor: Editor, target: BlockTarget) {
  const end = target.pos + target.node.nodeSize;
  const tr = editor.state.tr.insert(end, target.node.copy(target.node.content));
  tr.setSelection(firstCursor(tr.doc, end));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
}

export function deleteBlock(editor: Editor, target: BlockTarget) {
  editor.chain().focus().setNodeSelection(target.pos).deleteSelection().run();
}

/** A cursor at the start of the block at `pos`, or a node selection if it has no text. */
function firstCursor(doc: PmNode, pos: number): Selection {
  const node = doc.nodeAt(pos);
  if (node && !node.isTextblock && !node.inlineContent && node.isAtom) return NodeSelection.create(doc, pos);
  return TextSelection.near(doc.resolve(pos + 1));
}

/** Puts the cursor into a block so a command (turn into, insert) acts on it. */
export function focusBlock(editor: Editor, target: BlockTarget) {
  editor.view.dispatch(editor.state.tr.setSelection(firstCursor(editor.state.doc, target.pos)));
  editor.view.focus();
}

/**
 * Makes an empty paragraph right after a block (or reuses the block if it already is one) and puts
 * the cursor there, so an insert command fills it.
 */
export function openLineAfter(editor: Editor, target: BlockTarget) {
  const { node, pos } = target;
  if (node.type.name === "paragraph" && node.content.size === 0) {
    focusBlock(editor, target);
    return;
  }
  const end = pos + node.nodeSize;
  // Inside a list the new line is a new item, so it stays in the list.
  const fill = ITEMS.has(node.type.name)
    ? node.type.createAndFill()
    : editor.schema.nodes.paragraph!.create();
  if (!fill) return;
  const tr = editor.state.tr.insert(end, fill);
  tr.setSelection(TextSelection.near(tr.doc.resolve(end + 1)));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
}

/** Keyboard equivalents of the block handle, and editor-wide shortcuts. */
export const BlockKeys = Extension.create({
  name: "blockKeys",
  addKeyboardShortcuts() {
    const move = (direction: -1 | 1) => () => {
      const target = selectedBlock(this.editor.state);
      return target ? moveBlock(this.editor, target, direction) : false;
    };
    return {
      "Mod-Shift-ArrowUp": move(-1),
      "Mod-Shift-ArrowDown": move(1),
      "Alt-Shift-ArrowUp": move(-1),
      "Alt-Shift-ArrowDown": move(1),
      "Mod-\\": () => this.editor.chain().unsetAllMarks().unsetTextAlign().run(),
      "Mod-/": () => {
        requestEditorUi("shortcuts");
        return true;
      },
    };
  },
});
