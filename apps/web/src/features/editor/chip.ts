import { dateHref, dayOfHref, personHref } from "@octavo/core/chips";
import { m } from "@octavo/i18n/messages";
import { type Editor, Node } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { localDay, longDay, shortDay, storedDay } from "#/features/tasks/days.ts";
import { type ChipKind, chipKind } from "./chip-doc.ts";
import { openChipPanel } from "./chip-panel-bus.ts";

export type ChipValue = { href: string; label: string };

export const personChip = (person: { id: string; name: string }): ChipValue => ({
  href: personHref(person.id),
  label: `@${person.name}`,
});
export const dateChip = (day: string): ChipValue => ({ href: dateHref(day), label: storedDay(day) });

/** Same-site addresses of a person or a day; anything else is an ordinary link. */
function chipFrom(raw: string | null, text: string | null): ChipValue | false {
  if (!raw) return false;
  let href = raw;
  try {
    const url = new URL(raw, window.location.origin);
    if (url.origin === window.location.origin) href = url.pathname;
  } catch {
    return false;
  }
  if (!chipKind(href)) return false;
  const day = dayOfHref(href);
  const label = (text ?? "").replace(/\s+/g, " ").trim();
  return { href, label: label || (day ? storedDay(day) : "@") };
}

function paint(dom: HTMLElement, node: PmNode) {
  const href = String(node.attrs.href);
  const day = dayOfHref(href);
  dom.dataset.chip = day ? "date" : "person";
  dom.textContent = day ? shortDay(day) : String(node.attrs.label);
  dom.toggleAttribute("data-overdue", day !== null && day < localDay());
  if (day) dom.title = longDay(day);
  else dom.removeAttribute("title");
}

/** A person or a day in the text: one unit for the cursor, stored as a link (see chip-doc.ts). */
export const Chip = Node.create({
  name: "chip",
  group: "inline",
  inline: true,
  atom: true,
  draggable: false,

  addAttributes() {
    return { href: { default: "", rendered: false }, label: { default: "", rendered: false } };
  },

  parseHTML() {
    return [
      {
        tag: "span[data-chip]",
        priority: 100,
        getAttrs: (el) => chipFrom(el.getAttribute("data-href"), el.getAttribute("data-label")),
      },
      {
        tag: 'a[href*="/people/"], a[href*="/date/"]',
        priority: 100,
        getAttrs: (el) => chipFrom(el.getAttribute("href"), el.textContent),
      },
    ];
  },

  renderHTML({ node }) {
    const { href, label } = node.attrs as ChipValue;
    return ["span", { "data-chip": chipKind(href) ?? "", "data-href": href, "data-label": label }, label];
  },

  renderText: ({ node }) => String(node.attrs.label),

  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement("span");
      dom.className = "chip";
      paint(dom, node);
      dom.addEventListener("click", () => {
        const pos = getPos();
        const kind = chipKind(current.attrs.href);
        if (!editor.isEditable || typeof pos !== "number" || !kind) return;
        openChipPanel({ kind, target: { at: "chip", pos }, anchor: dom });
      });
      return {
        dom,
        update: (next) => {
          if (next.type !== current.type) return false;
          current = next;
          paint(dom, next);
          return true;
        },
      };
    };
  },

  addKeyboardShortcuts() {
    const remove = (side: "nodeBefore" | "nodeAfter") => () => {
      const { selection, tr } = this.editor.state;
      const chip = selection.empty ? selection.$from[side] : null;
      if (chip?.type.name !== this.name) return false;
      const from = side === "nodeBefore" ? selection.from - chip.nodeSize : selection.from;
      this.editor.view.dispatch(tr.delete(from, from + chip.nodeSize).scrollIntoView());
      return true;
    };
    return { Backspace: remove("nodeBefore"), Delete: remove("nodeAfter") };
  },
});

/** The person or the day of a checklist item: the first one in its own text, as the server reads it. */
export function chipOfItem(
  item: PmNode,
  itemPos: number,
  kind: ChipKind,
): { pos: number; node: PmNode } | null {
  let found: { pos: number; node: PmNode } | null = null;
  item.descendants((node, offset) => {
    if (found || /List$/.test(node.type.name)) return false;
    if (node.type.name === "chip" && chipKind(node.attrs.href) === kind)
      found = { pos: itemPos + 1 + offset, node };
    return true;
  });
  return found;
}

/** The checklist item around the cursor. */
export function itemAtCursor(editor: Editor): { pos: number; node: PmNode } | null {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type.name === "taskItem") return { pos: $from.before(depth), node };
  }
  return null;
}

/** Gives a checklist item its person or day, replaces the one it has, or takes it away (`null`). */
export function setItemChip(editor: Editor, itemPos: number, kind: ChipKind, value: ChipValue | null) {
  const { state, view } = editor;
  const item = state.doc.nodeAt(itemPos);
  if (item?.type.name !== "taskItem") return;
  const existing = chipOfItem(item, itemPos, kind);
  if (existing) {
    setChipAt(editor, existing.pos, value);
    return;
  }
  const line = item.firstChild;
  if (!value || !line) return;
  const { tr, schema } = state;
  const end = itemPos + 2 + line.content.size;
  const gap = line.content.size > 0 && !/\s$/.test(line.textBetween(0, line.content.size, "", "\uFFFC"));
  const chip = schema.nodes.chip!.create(value);
  tr.insert(end, gap ? [schema.text(" "), chip] : chip);
  // An item without text yet: the cursor belongs in front of the person, where the task goes.
  if (!line.content.size) {
    tr.insertText(" ", end);
    tr.setSelection(TextSelection.create(tr.doc, end));
  }
  view.dispatch(tr);
}

/** Changes the chip at a position, or removes it together with the space in front of it. */
export function setChipAt(editor: Editor, pos: number, value: ChipValue | null) {
  const { state, view } = editor;
  const node = state.doc.nodeAt(pos);
  if (node?.type.name !== "chip") return;
  const { tr } = state;
  if (value) tr.setNodeMarkup(pos, undefined, value);
  else {
    const before = state.doc.resolve(pos).nodeBefore;
    tr.delete(before?.isText && before.text?.endsWith(" ") ? pos - 1 : pos, pos + node.nodeSize);
  }
  view.dispatch(tr);
}

/** Puts a chip into the text, followed by a space to go on writing. */
export function insertChip(editor: Editor, range: { from: number; to: number }, value: ChipValue) {
  editor
    .chain()
    .focus()
    .insertContentAt(range, [
      { type: "chip", attrs: value },
      { type: "text", text: " " },
    ])
    .run();
}

export const chipPanelLabel = (kind: ChipKind) => (kind === "person" ? m.tasks_person() : m.tasks_date());
