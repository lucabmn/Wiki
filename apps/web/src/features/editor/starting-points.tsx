import type { TiptapNode } from "@octavo/core/markdown";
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

const TEMPLATES: { label: string; icon: Icon; content: TiptapNode[] }[] = [
  {
    label: "Meeting notes",
    icon: UsersThree,
    content: [
      h2("Attendees"),
      list("bulletList"),
      h2("Agenda"),
      list("orderedList"),
      h2("Notes"),
      p(),
      h2("Action items"),
      tasks,
    ],
  },
  {
    label: "How-to",
    icon: ListNumbers,
    content: [
      p("What this guide helps with, and who it is for."),
      h2("Before you start"),
      list("bulletList"),
      h2("Steps"),
      list("orderedList", 3),
      h2("If something goes wrong"),
      p(),
    ],
  },
  {
    label: "Decision",
    icon: CheckSquareOffset,
    content: [
      { type: "callout", attrs: { kind: "info" }, content: [p("Status: proposed")] },
      h2("Context"),
      p(),
      h2("Options"),
      list("bulletList", 2),
      h2("Decision"),
      p(),
      h2("Consequences"),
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
      <span className="text-sm text-subtle">Start from</span>
      {TEMPLATES.map((t) => (
        <button
          key={t.label}
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            editor
              .chain()
              .focus()
              .setContent({ type: "doc", content: t.content }, { emitUpdate: true })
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
          {t.label}
        </button>
      ))}
    </div>
  );
}
