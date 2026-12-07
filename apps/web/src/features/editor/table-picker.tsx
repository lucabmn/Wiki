import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { Table } from "@phosphor-icons/react";
import type { Editor } from "@tiptap/core";
import { useRef, useState } from "react";
import { EditorPopover } from "./menus.tsx";
import { ToolButton } from "./ui.tsx";

const MAX = 8;

/** Table button with a size grid: point at (or arrow to) the size, click or Enter inserts it. */
export function TablePicker({ editor, disabled }: { editor: Editor; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [size, setSize] = useState({ rows: 3, cols: 3 });
  const picked = useRef(false);

  const insert = (rows: number, cols: number) => {
    picked.current = true;
    editor.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run();
    setOpen(false);
  };

  return (
    <EditorPopover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setSize({ rows: 3, cols: 3 });
      }}
      returnFocus={() => {
        const back = !picked.current;
        picked.current = false;
        return back;
      }}
      className="p-3"
      trigger={<ToolButton label={m.editor_block_table()} disabled={disabled} icon={<Table size={18} />} />}
    >
      <div
        role="grid"
        tabIndex={0}
        aria-label={m.editor_table_picker_aria({ rows: size.rows, cols: size.cols })}
        className="grid gap-1 rounded-sm outline-none"
        style={{ gridTemplateColumns: `repeat(${MAX}, 1.25rem)` }}
        onKeyDown={(e) => {
          const moves: Record<string, [number, number]> = {
            ArrowRight: [0, 1],
            ArrowLeft: [0, -1],
            ArrowDown: [1, 0],
            ArrowUp: [-1, 0],
          };
          const move = moves[e.key];
          if (move) {
            e.preventDefault();
            setSize((s) => ({
              rows: Math.min(MAX, Math.max(1, s.rows + move[0])),
              cols: Math.min(MAX, Math.max(1, s.cols + move[1])),
            }));
          } else if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            insert(size.rows, size.cols);
          }
        }}
      >
        {Array.from({ length: MAX * MAX }, (_, i) => {
          const row = Math.floor(i / MAX) + 1;
          const col = (i % MAX) + 1;
          const on = row <= size.rows && col <= size.cols;
          return (
            <span
              key={i}
              role="gridcell"
              aria-hidden
              onMouseEnter={() => setSize({ rows: row, cols: col })}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insert(row, col)}
              className={cx(
                "size-5 rounded-xs border transition-colors duration-75",
                on ? "border-mark-strong bg-mark-soft" : "border-line-strong bg-panel",
              )}
            />
          );
        })}
      </div>
      <p className="mt-2 text-center text-xs text-muted tabular-nums">
        {m.editor_table_picker_size({ cols: size.cols, rows: size.rows })}
      </p>
    </EditorPopover>
  );
}
