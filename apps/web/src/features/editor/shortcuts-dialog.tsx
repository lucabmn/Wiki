import { m } from "@octavo/i18n/messages";
import { Dialog } from "@octavo/ui/dialog";
import { Kbd } from "@octavo/ui/kbd";
import type { Editor } from "@tiptap/core";
import { useEffect, useState } from "react";
import { formatShortcut } from "./ui.tsx";
import { onEditorUi } from "./ui-events.ts";

const GROUPS: { id: string; title: () => string; rows: [label: () => string, keys: string][] }[] = [
  {
    id: "text",
    title: m.editor_shortcuts_group_text,
    rows: [
      [m.editor_mark_bold, "Mod-b"],
      [m.editor_mark_italic, "Mod-i"],
      [m.editor_mark_underline, "Mod-u"],
      [m.editor_mark_strike, "Mod-Shift-s"],
      [m.editor_mark_highlight, "Mod-Shift-h"],
      [m.editor_link, "Mod-k"],
      [m.editor_toolbar_clear, "Mod-\\"],
    ],
  },
  {
    id: "blocks",
    title: m.editor_shortcuts_group_blocks,
    rows: [
      [m.editor_shortcuts_headings, "Mod-Alt-1"],
      [m.editor_block_text, "Mod-Alt-0"],
      [m.editor_block_bullets, "Mod-Shift-8"],
      [m.editor_block_numbers, "Mod-Shift-7"],
      [m.editor_block_checklist, "Mod-Shift-9"],
      [m.editor_shortcuts_indent, "Tab"],
      [m.editor_shortcuts_move_up, "Mod-Shift-ArrowUp"],
      [m.editor_shortcuts_move_down, "Mod-Shift-ArrowDown"],
    ],
  },
  {
    id: "typing",
    title: m.editor_shortcuts_group_typing,
    rows: [
      [m.editor_shortcuts_insert, "/"],
      [m.editor_block_page_link, "@"],
      [m.editor_toolbar_undo, "Mod-z"],
      [m.editor_toolbar_redo, "Mod-Shift-z"],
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
      title={m.editor_shortcuts_title()}
      className="w-[min(40rem,calc(100vw-2rem))]"
    >
      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
        {GROUPS.map((group) => (
          <section key={group.id} className="min-w-0">
            <h3 className="mb-1.5 text-xs text-subtle">{group.title()}</h3>
            <dl className="space-y-1">
              {group.rows.map(([label, keys]) => (
                <div key={keys} className="flex h-7 items-center justify-between gap-3 text-sm">
                  <dt className="truncate text-fg">{label()}</dt>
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
