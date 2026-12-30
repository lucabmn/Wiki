import { m } from "@octavo/i18n/messages";
import TaskItem from "@tiptap/extension-task-item";
import type { Node as PmNode } from "@tiptap/pm/model";
import type { NodeView } from "@tiptap/pm/view";
import { chipOfItem } from "./chip.ts";
import type { ChipKind } from "./chip-doc.ts";
import { openChipPanel } from "./chip-panel-bus.ts";

const ICONS: Record<ChipKind, string> = {
  person:
    '<circle cx="6.5" cy="5.25" r="2.75"/><path d="M1.75 13.25c.6-2.3 2.4-3.6 4.75-3.6s4.15 1.3 4.75 3.6"/><path d="M12.75 5.5v4M10.75 7.5h4"/>',
  date: '<rect x="2" y="3" width="12" height="11" rx="1.5"/><path d="M2 6.5h12M5 1.75V4M11 1.75V4"/>',
};

function control(kind: ChipKind, open: (anchor: Element) => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  // Keyboard users have the same two controls in the toolbar; here they would interrupt the text.
  button.tabIndex = -1;
  button.dataset.kind = kind;
  const label = kind === "person" ? m.tasks_assign() : m.tasks_set_due();
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[kind]}</svg>`;
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", () => open(button));
  return button;
}

/** A checklist item that offers a person and a day at its end until it has them. */
export const PageTaskItem = TaskItem.extend({
  addNodeView() {
    const base = this.parent?.();
    if (!base) return null;
    return (props) => {
      const view = base(props) as NodeView;
      const { getPos, editor } = props;
      const open = (kind: ChipKind) => (anchor: Element) => {
        const pos = getPos();
        if (typeof pos === "number" && editor.isEditable)
          openChipPanel({ kind, target: { at: "item", pos }, anchor });
      };
      const controls = document.createElement("span");
      controls.className = "task-controls";
      controls.contentEditable = "false";
      const person = control("person", open("person"));
      const date = control("date", open("date"));
      controls.append(person, date);
      const sync = (node: PmNode) => {
        person.hidden = chipOfItem(node, 0, "person") !== null;
        date.hidden = chipOfItem(node, 0, "date") !== null;
      };
      sync(props.node);
      view.dom.appendChild(controls);
      const update = view.update?.bind(view);
      return {
        ...view,
        update: (node, decorations, innerDecorations) => {
          if (update && !update(node, decorations, innerDecorations)) return false;
          sync(node);
          return true;
        },
        stopEvent: (event) => controls.contains(event.target as globalThis.Node),
        ignoreMutation: (mutation) =>
          mutation.type !== "selection" && !view.contentDOM?.contains(mutation.target),
      } satisfies NodeView;
    };
  },
}).configure({
  nested: true,
  a11y: {
    checkboxLabel: (node) =>
      m.tasks_tick({ task: node.firstChild?.textContent.trim() || m.tasks_untitled() }),
  },
});
