import { Menu as BaseMenu } from "@base-ui/react/menu";
import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { ArrowDown, ArrowUp, Copy, DotsSixVertical, Plus, Trash } from "@phosphor-icons/react";
import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { ALL_BLOCKS, type ActionContext, TURN_INTO } from "./actions.ts";
import {
  type BlockTarget,
  blockAround,
  deleteBlock,
  duplicateBlock,
  focusBlock,
  moveBlock,
  openLineAfter,
  selectedBlock,
  startBlockDrag,
} from "./blocks.ts";
import { EditorMenuItem, EditorMenuSeparator, EditorSubmenu } from "./menus.tsx";
import { Hint } from "./ui.tsx";

const POPUP =
  "pop-motion min-w-52 rounded-lg border border-line bg-raised p-1 shadow-pop outline-none max-h-(--available-height) overflow-y-auto";

/** A menu opened by code (the handle buttons are also drag sources, so they cannot be menu triggers). */
function AnchoredMenu({
  open,
  onClose,
  anchor,
  children,
}: {
  open: boolean;
  onClose: (chosen: boolean) => void;
  anchor: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const chosen = useRef(false);
  return (
    <BaseMenu.Root
      open={open}
      onOpenChange={(next, details) => {
        if (next) return;
        chosen.current = details.reason === "item-press";
        onClose(chosen.current);
      }}
    >
      <BaseMenu.Portal>
        <BaseMenu.Positioner
          anchor={anchor}
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="z-50 outline-none"
        >
          <BaseMenu.Popup className={POPUP} finalFocus={() => !chosen.current}>
            {children}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

const canTurnInto = (target: BlockTarget) =>
  target.node.isTextblock ||
  ["listItem", "taskItem", "blockquote", "callout"].includes(target.node.type.name);

/** Turn into, duplicate, move and delete for one block; shared by the handle and the phone toolbar. */
export function BlockMenuItems({
  editor,
  target,
  ctx,
}: {
  editor: Editor;
  target: BlockTarget;
  ctx: ActionContext;
}) {
  const $pos = editor.state.doc.resolve(target.pos);
  const index = $pos.index();
  const last = $pos.parent.childCount - 1;
  return (
    <>
      {canTurnInto(target) ? (
        <>
          <EditorSubmenu label={m.editor_block_menu_turn_into()}>
            {TURN_INTO.map((action) => (
              <EditorMenuItem
                key={action.id}
                icon={<action.icon size={16} />}
                onClick={() => {
                  focusBlock(editor, target);
                  action.run(editor, ctx);
                }}
              >
                {action.label()}
              </EditorMenuItem>
            ))}
          </EditorSubmenu>
          <EditorMenuSeparator />
        </>
      ) : null}
      <EditorMenuItem icon={<Copy size={16} />} onClick={() => duplicateBlock(editor, target)}>
        {m.editor_block_menu_duplicate()}
      </EditorMenuItem>
      <EditorMenuItem
        icon={<ArrowUp size={16} />}
        shortcut="Mod-Shift-ArrowUp"
        disabled={index === 0}
        onClick={() => {
          moveBlock(editor, target, -1);
          editor.view.focus();
        }}
      >
        {m.editor_block_menu_move_up()}
      </EditorMenuItem>
      <EditorMenuItem
        icon={<ArrowDown size={16} />}
        shortcut="Mod-Shift-ArrowDown"
        disabled={index >= last}
        onClick={() => {
          moveBlock(editor, target, 1);
          editor.view.focus();
        }}
      >
        {m.editor_block_menu_move_down()}
      </EditorMenuItem>
      <EditorMenuSeparator />
      <EditorMenuItem icon={<Trash size={16} />} danger onClick={() => deleteBlock(editor, target)}>
        {m.editor_block_menu_delete()}
      </EditorMenuItem>
    </>
  );
}

type Placement = { target: BlockTarget; top: number; left: number; quiet: boolean };

/** Vertical centre of a block's first line, relative to its top edge. */
function firstLineOffset(el: HTMLElement): number {
  const text = el.matches("li") ? (el.querySelector<HTMLElement>(":scope > p, :scope > div > p") ?? el) : el;
  if (!/^(P|H1|H2|H3)$/.test(text.tagName)) return 14;
  const style = getComputedStyle(text);
  const line = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.5;
  return text.getBoundingClientRect().top - el.getBoundingClientRect().top + line / 2;
}

/**
 * Left-margin handle for the block under the pointer (or the cursor's block): plus inserts below,
 * the grip drags the block or, when clicked, opens the block menu.
 */
export function BlockHandle({
  editor,
  ctx,
  surface,
}: {
  editor: Editor;
  ctx: ActionContext;
  surface: RefObject<HTMLElement | null>;
}) {
  const [place, setPlace] = useState<Placement | null>(null);
  const [menu, setMenu] = useState<"insert" | "block" | null>(null);
  const plus = useRef<HTMLButtonElement>(null);
  const grip = useRef<HTMLButtonElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const frozen = menu !== null;

  const placeFor = useCallback(
    (target: BlockTarget | null, quiet: boolean) => {
      const root = surface.current;
      const dom = target ? editor.view.nodeDOM(target.pos) : null;
      if (!target || !root || !(dom instanceof HTMLElement)) {
        setPlace(null);
        return;
      }
      const box = root.getBoundingClientRect();
      const rect = dom.getBoundingClientRect();
      const marker = dom.matches("li") ? 22 : 0;
      setPlace({
        target,
        quiet,
        top: rect.top - box.top + firstLineOffset(dom) - 14,
        left: rect.left - box.left - marker - 58,
      });
    },
    [editor, surface],
  );

  // Pointer: the block whose row the pointer is in, including the margin left of the text.
  useEffect(() => {
    if (frozen) return;
    let frame = 0;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const root = surface.current;
        if (!root || !editor.isEditable) return;
        if (handle.current?.contains(event.target as Node)) return;
        const content = editor.view.dom.getBoundingClientRect();
        const inside =
          event.clientY >= content.top &&
          event.clientY <= content.bottom &&
          event.clientX >= content.left - 96 &&
          event.clientX <= content.right + 24;
        if (!inside) {
          setPlace((p) => (p && !p.quiet ? null : p));
          return;
        }
        const x = Math.min(Math.max(event.clientX, content.left + 2), content.right - 2);
        const hit = editor.view.posAtCoords({ left: x, top: event.clientY });
        if (!hit) return;
        const $pos = editor.state.doc.resolve(hit.inside >= 0 ? hit.inside : hit.pos);
        const atom = hit.inside >= 0 ? editor.state.doc.nodeAt(hit.inside) : null;
        const target =
          atom && $pos.depth === 0
            ? { pos: hit.inside, node: atom }
            : blockAround(editor.state.doc.resolve(hit.pos));
        placeFor(target, false);
      });
    };
    document.addEventListener("pointermove", onMove);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointermove", onMove);
    };
  }, [editor, surface, placeFor, frozen]);

  // Keyboard and clicks: the cursor's block gets a quiet handle; typing hides it.
  useEffect(() => {
    if (frozen) return;
    const onSelection = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (transaction.docChanged) {
        setPlace(null);
        return;
      }
      if (!editor.isFocused) return;
      placeFor(selectedBlock(editor.state), true);
    };
    const onBlur = () => setPlace((p) => (p?.quiet ? null : p));
    editor.on("transaction", onSelection);
    editor.on("blur", onBlur);
    return () => {
      editor.off("transaction", onSelection);
      editor.off("blur", onBlur);
    };
  }, [editor, placeFor, frozen]);

  // A block dragged into the margin beside the text (where the handle sits) still lands on that row.
  useEffect(() => {
    const forward = (event: DragEvent) => {
      const { view } = editor;
      if (!view.dragging || view.dom.contains(event.target as Node)) return;
      const box = view.dom.getBoundingClientRect();
      const { clientX, clientY } = event;
      if (clientY < box.top || clientY > box.bottom || clientX < box.left - 120 || clientX > box.right + 48)
        return;
      event.preventDefault();
      view.dom.dispatchEvent(
        new DragEvent(event.type, {
          clientX: Math.min(Math.max(clientX, box.left + 4), box.right - 4),
          clientY,
          dataTransfer: event.dataTransfer,
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    document.addEventListener("dragover", forward);
    document.addEventListener("drop", forward);
    return () => {
      document.removeEventListener("dragover", forward);
      document.removeEventListener("drop", forward);
    };
  }, [editor]);

  if (!place) return null;
  const { target } = place;

  return (
    <div
      ref={handle}
      className={cx("block-handle", place.quiet && !frozen && "is-quiet")}
      style={{ top: place.top, left: place.left }}
      contentEditable={false}
    >
      <Hint label={m.editor_handle_insert()} side="top">
        <button
          ref={plus}
          type="button"
          aria-label={m.editor_handle_insert()}
          aria-haspopup="menu"
          aria-expanded={menu === "insert"}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setMenu("insert")}
          className="block-handle-button"
        >
          <Plus size={16} />
        </button>
      </Hint>
      <Hint label={m.editor_handle_grip_hint()} side="top">
        <button
          ref={grip}
          type="button"
          draggable
          aria-label={m.editor_handle_grip_aria()}
          aria-haspopup="menu"
          aria-expanded={menu === "block"}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => {
            editor.view.dispatch(
              editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, target.pos)),
            );
            setMenu("block");
          }}
          onDragStart={(event) => startBlockDrag(editor, target, event.dataTransfer)}
          onDragEnd={() => setPlace(null)}
          className="block-handle-button cursor-grab active:cursor-grabbing"
        >
          <DotsSixVertical size={18} weight="bold" />
        </button>
      </Hint>

      <AnchoredMenu
        open={menu === "insert"}
        anchor={plus}
        onClose={(chosen) => {
          setMenu(null);
          if (!chosen) editor.view.focus();
        }}
      >
        {ALL_BLOCKS.map((action) => (
          <EditorMenuItem
            key={action.id}
            icon={<action.icon size={16} />}
            onClick={() => {
              openLineAfter(editor, target);
              action.run(editor, ctx);
            }}
          >
            {action.label()}
          </EditorMenuItem>
        ))}
      </AnchoredMenu>
      <AnchoredMenu
        open={menu === "block"}
        anchor={grip}
        onClose={(chosen) => {
          setMenu(null);
          if (!chosen) focusBlock(editor, target);
        }}
      >
        <BlockMenuItems editor={editor} target={target} ctx={ctx} />
      </AnchoredMenu>
    </div>
  );
}
