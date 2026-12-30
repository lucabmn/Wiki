import { autoUpdate, computePosition, flip, offset, shift } from "@floating-ui/dom";
import { dayOfHref, personOfHref } from "@octavo/core/chips";
import { type Editor, posToDOMRect } from "@tiptap/core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DatePicker } from "#/features/tasks/date-picker.tsx";
import { PersonPicker } from "#/features/tasks/person-picker.tsx";
import {
  chipOfItem,
  chipPanelLabel,
  type ChipValue,
  dateChip,
  insertChip,
  itemAtCursor,
  personChip,
  setChipAt,
  setItemChip,
} from "./chip.ts";
import { type ChipRequest, onChipPanel } from "./chip-panel-bus.ts";

type Open = ChipRequest & {
  /** Where a chip goes that is not there yet. */
  range: { from: number; to: number };
  /** The address the target has now, to show it as chosen. */
  current: string | null;
  /** Whether the cursor was in the text; it goes back there. */
  focused: boolean;
};

/** The person and date picker of the editor: for a checklist item, a chip in the text, or the cursor. */
export function ChipPanel({ editor, pageId }: { editor: Editor; pageId: string }) {
  const [open, setOpen] = useState<Open | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(
    () =>
      onChipPanel((request) => {
        if (!editor.isEditable || editor.isDestroyed) return;
        const { state } = editor;
        const { from, to } = state.selection;
        const item = request.target.at === "cursor" ? itemAtCursor(editor) : null;
        const target = item ? { at: "item" as const, pos: item.pos } : request.target;
        const node = target.at === "cursor" ? null : state.doc.nodeAt(target.pos);
        const chip = target.at === "item" && node ? chipOfItem(node, target.pos, request.kind)?.node : node;
        setOpen({
          ...request,
          target,
          range: { from, to },
          current: chip?.type.name === "chip" ? String(chip.attrs.href) : null,
          focused: request.target.at === "cursor" || editor.view.hasFocus(),
        });
      }),
    [editor],
  );

  const close = useCallback(
    (value?: ChipValue | null) => {
      setOpen(null);
      if (!open || editor.isDestroyed) return;
      if (open.focused) editor.view.focus();
      if (value === undefined) return;
      if (open.target.at === "item") setItemChip(editor, open.target.pos, open.kind, value);
      else if (open.target.at === "chip") setChipAt(editor, open.target.pos, value);
      else if (value) insertChip(editor, open.range, value);
    },
    [editor, open],
  );

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el || !open) return;
    const cursor = {
      getBoundingClientRect: () => {
        const size = editor.state.doc.content.size;
        return posToDOMRect(editor.view, Math.min(open.range.from, size), Math.min(open.range.to, size));
      },
    };
    const reference = open.anchor?.isConnected ? open.anchor : cursor;
    return autoUpdate(reference, el, () => {
      void computePosition(reference, el, {
        placement: "bottom-start",
        strategy: "fixed",
        middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8, crossAxis: true })],
      }).then(({ x, y }) => {
        el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      });
    });
  }, [editor, open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node)) setOpen(null);
    };
    // A change under the open panel (undo, another shortcut) would move what it points at.
    const changed = () => setOpen(null);
    document.addEventListener("pointerdown", outside, true);
    editor.on("update", changed);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      editor.off("update", changed);
    };
  }, [editor, open]);

  if (!open) return null;
  const clear = open.current ? () => close(null) : undefined;
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={chipPanelLabel(open.kind)}
      className="pop-motion fixed top-0 left-0 z-50 rounded-lg border border-line bg-raised shadow-pop"
    >
      {open.kind === "person" ? (
        <PersonPicker
          pageId={pageId}
          selectedId={personOfHref(open.current)}
          onPick={(person) => close(personChip(person))}
          onClear={clear}
          onCancel={() => close()}
        />
      ) : (
        <DatePicker
          value={dayOfHref(open.current)}
          onPick={(day) => close(dateChip(day))}
          onClear={clear}
          onCancel={() => close()}
        />
      )}
    </div>,
    document.body,
  );
}
