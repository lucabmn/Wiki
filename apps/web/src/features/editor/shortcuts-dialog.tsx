import { Dialog } from "@octavo/ui/dialog";
import { Kbd } from "@octavo/ui/kbd";
import type { Editor } from "@tiptap/core";
import { useEffect, useState } from "react";
import { formatShortcut } from "./ui.tsx";
import { onEditorUi } from "./ui-events.ts";

const GROUPS: { title: string; rows: [string, string][] }[] = [
  {
    title: "Text",
    rows: [
      ["Bold", "Mod-b"],
      ["Italic", "Mod-i"],
      ["Underline", "Mod-u"],
      ["Strikethrough", "Mod-Shift-s"],
      ["Highlight", "Mod-Shift-h"],
      ["Link", "Mod-k"],
      ["Clear formatting", "Mod-\\"],
    ],
  },
  {
    title: "Blocks",
    rows: [
      ["Heading 1 to 3", "Mod-Alt-1"],
      ["Text", "Mod-Alt-0"],
      ["Bulleted list", "Mod-Shift-8"],
      ["Numbered list", "Mod-Shift-7"],
      ["Checklist", "Mod-Shift-9"],
      ["Indent, outdent", "Tab"],
      ["Move block up", "Mod-Shift-ArrowUp"],
      ["Move block down", "Mod-Shift-ArrowDown"],
    ],
  },
  {
    title: "While typing",
    rows: [
      ["Insert anything", "/"],
      ["Link to a page", "@"],
      ["Undo", "Mod-z"],
      ["Redo", "Mod-Shift-z"],
    ],
  },
];

/** Compact list of keyboard shortcuts; opened from the toolbar or with Ctrl+/. */
export function ShortcutsDialog({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  useEffect(() => onEditorUi("shortcuts", () => setOpen(true)), []);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) window.setTimeout(() => editor.commands.focus(), 0);
      }}
      title="Keyboard shortcuts"
      className="w-[min(40rem,calc(100vw-2rem))]"
    >
      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
        {GROUPS.map((group) => (
          <section key={group.title} className="min-w-0">
            <h3 className="mb-1.5 text-xs text-subtle">{group.title}</h3>
            <dl className="space-y-1">
              {group.rows.map(([label, keys]) => (
                <div key={label} className="flex h-7 items-center justify-between gap-3 text-sm">
                  <dt className="truncate text-fg">{label}</dt>
                  <dd>
                    <Kbd>{formatShortcut(keys)}</Kbd>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
