import type { TiptapNode } from "@octavo/core/markdown";
import { m } from "@octavo/i18n/messages";
import { CheckSquareOffset, type Icon, ListNumbers, UsersThree } from "@phosphor-icons/react";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";

const h2 = (text: string): TiptapNode => ({
  type: "heading",
  attrs: { level: 2 },
  content: [{ type: "text", text }],
});
const p = (text?: string): TiptapNode => ({
  type: "paragraph",
  content: text ? [{ type: "text", text }] : [],
});
const list = (type: "bulletList" | "orderedList", n = 1): TiptapNode => ({
  type,
  content: Array.from({ length: n }, () => ({ type: "listItem", content: [p()] })),
});
const tasks: TiptapNode = {
  type: "taskList",
  content: [{ type: "taskItem", attrs: { checked: false }, content: [p()] }],
};

// The outline is built when it is inserted, in the language of the person who clicks.
const TEMPLATES: { id: string; label: () => string; icon: Icon; content: () => TiptapNode[] }[] = [
  {
    id: "meeting",
    label: m.editor_template_meeting,
    icon: UsersThree,
    content: () => [
      h2(m.editor_template_meeting_attendees()),
      list("bulletList"),
      h2(m.editor_template_meeting_agenda()),
      list("orderedList"),
      h2(m.editor_template_meeting_notes()),
      p(),
      h2(m.editor_template_meeting_actions()),
      tasks,
    ],
  },
  {
    id: "howto",
    label: m.editor_template_howto,
    icon: ListNumbers,
    content: () => [
      p(m.editor_template_howto_intro()),
      h2(m.editor_template_howto_before()),
      list("bulletList"),
      h2(m.editor_template_howto_steps()),
      list("orderedList", 3),
      h2(m.editor_template_howto_trouble()),
      p(),
    ],
  },
  {
    id: "decision",
    label: m.editor_template_decision,
    icon: CheckSquareOffset,
    content: () => [
      { type: "callout", attrs: { kind: "info" }, content: [p(m.editor_template_decision_status())] },
      h2(m.editor_template_decision_context()),
      p(),
      h2(m.editor_template_decision_options()),
      list("bulletList", 2),
      h2(m.editor_template_decision_outcome()),
      p(),
      h2(m.editor_template_decision_consequences()),
      p(),
    ],
  },
];

/** One-click outlines offered while the page is empty; typing anything hides them. */
export function StartingPoints({ editor }: { editor: Editor }) {
  const empty = useEditorState({ editor, selector: ({ editor: e }) => e.isEmpty });
  if (!empty) return null;
  return (
    <div className="starting-points" contentEditable={false}>
      <span className="text-sm text-subtle">{m.editor_template_intro()}</span>
      {TEMPLATES.map((t) => (
        <button
          key={t.id}
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            editor
              .chain()
              .focus()
              .setContent({ type: "doc", content: t.content() }, { emitUpdate: true })
              .run();
            // The cursor goes to the first empty line of the outline.
            let target = 1;
            editor.state.doc.descendants((node, pos) => {
              if (target > 1) return false;
              if (node.isTextblock && node.content.size === 0) target = pos + 1;
              return true;
            });
            editor.commands.setTextSelection(target);
          }}
          className="starting-point"
        >
          <t.icon size={16} />
          {t.label()}
        </button>
      ))}
    </div>
  );
}
