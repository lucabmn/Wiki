import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import {
  ArrowLineDown,
  ArrowLineLeft,
  ArrowLineRight,
  ArrowLineUp,
  Plus,
  SquareHalf,
  SquareHalfBottom,
  Trash,
  X,
} from "@phosphor-icons/react";
import type { Editor } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";
import { type RefObject, useCallback, useEffect, useState } from "react";
import { EditorMenu, EditorMenuItem, EditorMenuSeparator } from "./menus.tsx";
import { Hint } from "./ui.tsx";

type Active = { pos: number; node: PmNode; row: number; col: number };

type Layout = {
  box: { top: number; left: number; width: number; height: number };
  rows: { top: number; height: number }[];
  cols: { left: number; width: number }[];
};

/** The table and cell a document position is in. */
function tableAt(editor: Editor, pos: number): Active | null {
  const $pos = editor.state.doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name !== "table") continue;
    const tablePos = $pos.before(depth);
    const map = TableMap.get(node);
    const cellDepth = depth + 2;
    if ($pos.depth < cellDepth) return { pos: tablePos, node, row: 0, col: 0 };
    const rect = map.findCell($pos.before(cellDepth) - tablePos - 1);
    return { pos: tablePos, node, row: rect.top, col: rect.left };
  }
  return null;
}

/** Puts the cursor in a cell, so the table commands act on its row and column. */
function selectCell(editor: Editor, table: Active, row: number, col: number) {
  const map = TableMap.get(table.node);
  const cell = table.pos + 1 + map.map[row * map.width + col]!;
  const tr = editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(cell + 1)));
  editor.view.dispatch(tr);
}

const headerRowOn = (table: PmNode) => table.firstChild?.firstChild?.type.name === "tableHeader";
const headerColOn = (table: PmNode) =>
  table.childCount > 1 && table.child(1).firstChild?.type.name === "tableHeader";

/**
 * Controls around the table the cursor (or pointer) is in: a grip per row and column with its menu,
 * and "+" edges that add a row or a column at the end.
 */
export function TableControls({
  editor,
  surface,
}: {
  editor: Editor;
  surface: RefObject<HTMLElement | null>;
}) {
  const [active, setActive] = useState<Active | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dragging, setDragging] = useState(false);

  // The grips and add edges sit over the text; a block dropped on them would be lost.
  useEffect(() => {
    const start = () => setDragging(true);
    const end = () => setDragging(false);
    document.addEventListener("dragstart", start);
    document.addEventListener("dragend", end);
    document.addEventListener("drop", end);
    return () => {
      document.removeEventListener("dragstart", start);
      document.removeEventListener("dragend", end);
      document.removeEventListener("drop", end);
    };
  }, []);

  const measure = useCallback(
    (table: Active | null) => {
      const root = surface.current;
      const dom = table ? editor.view.nodeDOM(table.pos) : null;
      const wrapper = dom instanceof HTMLElement ? dom : null;
      const el = wrapper?.querySelector("table");
      if (!table || !root || !wrapper || !el) {
        setLayout(null);
        return;
      }
      const base = root.getBoundingClientRect();
      const box = wrapper.getBoundingClientRect();
      const rows = Array.from(el.rows).map((r) => {
        const rect = r.getBoundingClientRect();
        return { top: rect.top - base.top, height: rect.height };
      });
      const first = el.rows[0];
      const cols = first
        ? Array.from(first.cells).flatMap((c) => {
            const rect = c.getBoundingClientRect();
            const span = c.colSpan || 1;
            return Array.from({ length: span }, (_, i) => ({
              left: rect.left - base.left + (rect.width / span) * i,
              width: rect.width / span,
            }));
          })
        : [];
      setLayout({
        box: { top: box.top - base.top, left: box.left - base.left, width: box.width, height: box.height },
        rows,
        // Columns scrolled out of the wrapper get no grip.
        cols: cols.filter((c) => c.left + c.width > box.left - base.left && c.left < box.right - base.left),
      });
    },
    [editor, surface],
  );

  useEffect(() => {
    if (menuOpen) return;
    const fromSelection = () => {
      const table = editor.isFocused ? tableAt(editor, editor.state.selection.from) : null;
      setActive(table);
      measure(table);
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Element | null;
      const cell = target?.closest?.("td, th");
      if (!cell || !editor.view.dom.contains(cell)) return;
      const pos = editor.view.posAtDOM(cell, 0);
      const table = tableAt(editor, pos);
      if (table) {
        setActive(table);
        measure(table);
      }
    };
    fromSelection();
    editor.on("transaction", fromSelection);
    document.addEventListener("pointerover", onPointer);
    return () => {
      editor.off("transaction", fromSelection);
      document.removeEventListener("pointerover", onPointer);
    };
  }, [editor, measure, menuOpen]);

  // Horizontal scrolling inside the table and resizing move the cells.
  useEffect(() => {
    if (!active) return;
    const dom = editor.view.nodeDOM(active.pos);
    if (!(dom instanceof HTMLElement)) return;
    const update = () => measure(tableAt(editor, active.pos + 1) ?? null);
    dom.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(dom);
    return () => {
      dom.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [editor, active, measure]);

  if (!active || !layout || dragging || !editor.isEditable) return null;
  const { box, rows, cols } = layout;
  const map = TableMap.get(active.node);
  const run = (row: number, col: number, command: () => void) => () => {
    selectCell(editor, active, row, col);
    command();
  };
  const chain = () => editor.chain().focus();
  const row = Math.min(active.row, rows.length - 1);
  const col = Math.min(active.col, map.width - 1);
  const rowBox = rows[row];
  const colBox = cols.find((_, i) => i === col) ?? null;
  const trackOpen = (open: boolean) => setMenuOpen(open);

  return (
    <div className="table-controls" contentEditable={false}>
      {rowBox ? (
        <EditorMenu
          onOpenChange={trackOpen}
          side="right"
          trigger={
            <button
              type="button"
              aria-label={m.editor_table_row_options_aria({ number: row + 1 })}
              onMouseDown={(e) => e.preventDefault()}
              className="table-grip is-row"
              style={{ top: rowBox.top + 4, left: box.left - 18, height: Math.max(rowBox.height - 8, 12) }}
            />
          }
        >
          <EditorMenuItem
            icon={<ArrowLineUp size={16} />}
            onClick={run(row, col, () => chain().addRowBefore().run())}
          >
            {m.editor_table_insert_row_above()}
          </EditorMenuItem>
          <EditorMenuItem
            icon={<ArrowLineDown size={16} />}
            onClick={run(row, col, () => chain().addRowAfter().run())}
          >
            {m.editor_table_insert_row_below()}
          </EditorMenuItem>
          {row === 0 ? (
            <EditorMenuItem
              icon={<SquareHalfBottom size={16} />}
              checked={headerRowOn(active.node)}
              onClick={run(row, col, () => chain().toggleHeaderRow().run())}
            >
              {m.editor_table_header_row()}
            </EditorMenuItem>
          ) : null}
          <EditorMenuSeparator />
          <EditorMenuItem
            icon={<X size={16} />}
            danger
            disabled={map.height < 2}
            onClick={run(row, col, () => chain().deleteRow().run())}
          >
            {m.editor_table_delete_row()}
          </EditorMenuItem>
          <EditorMenuItem
            icon={<Trash size={16} />}
            danger
            onClick={run(row, col, () => chain().deleteTable().run())}
          >
            {m.editor_table_delete()}
          </EditorMenuItem>
        </EditorMenu>
      ) : null}

      {colBox ? (
        <EditorMenu
          onOpenChange={trackOpen}
          trigger={
            <button
              type="button"
              aria-label={m.editor_table_column_options_aria({ number: col + 1 })}
              onMouseDown={(e) => e.preventDefault()}
              className="table-grip is-col"
              style={{ left: colBox.left + 4, top: box.top - 18, width: Math.max(colBox.width - 8, 12) }}
            />
          }
        >
          <EditorMenuItem
            icon={<ArrowLineLeft size={16} />}
            onClick={run(row, col, () => chain().addColumnBefore().run())}
          >
            {m.editor_table_insert_column_left()}
          </EditorMenuItem>
          <EditorMenuItem
            icon={<ArrowLineRight size={16} />}
            onClick={run(row, col, () => chain().addColumnAfter().run())}
          >
            {m.editor_table_insert_column_right()}
          </EditorMenuItem>
          {col === 0 ? (
            <EditorMenuItem
              icon={<SquareHalf size={16} />}
              checked={headerColOn(active.node)}
              onClick={run(row, col, () => chain().toggleHeaderColumn().run())}
            >
              {m.editor_table_header_column()}
            </EditorMenuItem>
          ) : null}
          <EditorMenuSeparator />
          <EditorMenuItem
            icon={<X size={16} />}
            danger
            disabled={map.width < 2}
            onClick={run(row, col, () => chain().deleteColumn().run())}
          >
            {m.editor_table_delete_column()}
          </EditorMenuItem>
          <EditorMenuItem
            icon={<Trash size={16} />}
            danger
            onClick={run(row, col, () => chain().deleteTable().run())}
          >
            {m.editor_table_delete()}
          </EditorMenuItem>
        </EditorMenu>
      ) : null}

      <Hint label={m.editor_table_add_row()} side="bottom">
        <button
          type="button"
          aria-label={m.editor_table_add_row()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            selectCell(editor, active, map.height - 1, 0);
            chain().addRowAfter().run();
            const table = tableAt(editor, active.pos + 1);
            if (table) selectCell(editor, table, map.height, 0);
          }}
          className="table-add is-row"
          style={{ top: box.top + box.height + 4, left: box.left, width: box.width }}
        >
          <Plus size={12} weight="bold" />
        </button>
      </Hint>
      <Hint label={m.editor_table_add_column()} side="right">
        <button
          type="button"
          aria-label={m.editor_table_add_column()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            selectCell(editor, active, 0, map.width - 1);
            chain().addColumnAfter().run();
            const table = tableAt(editor, active.pos + 1);
            if (table) selectCell(editor, table, 0, map.width);
          }}
          className={cx("table-add is-col")}
          style={{ top: box.top, left: box.left + box.width + 4, height: box.height }}
        >
          <Plus size={12} weight="bold" />
        </button>
      </Hint>
    </div>
  );
}
