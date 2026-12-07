import { autoUpdate, computePosition, flip, offset, shift } from "@floating-ui/dom";
import { m } from "@octavo/i18n/messages";
import { type Editor, posToDOMRect } from "@tiptap/core";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EmojiGrid } from "./emoji-grid.tsx";
import { onEditorUi } from "./ui-events.ts";

/** Emoji search floating at the cursor; opened from the Insert menu. */
export function EmojiPanel({ editor }: { editor: Editor }) {
  const [at, setAt] = useState<number | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(
    () =>
      onEditorUi("emoji", () => {
        if (editor.isEditable) setAt(editor.state.selection.to);
      }),
    [editor],
  );

  const close = (emoji: string | null) => {
    setAt(null);
    if (editor.isDestroyed || at === null) return;
    // Focus now, not a frame later, so the next keys land after the emoji.
    editor.view.focus();
    const pos = Math.min(at, editor.state.doc.content.size);
    const chain = editor.chain().focus().setTextSelection(pos);
    if (emoji) chain.insertContent(emoji);
    chain.run();
  };

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el || at === null) return;
    const reference = {
      getBoundingClientRect: () => posToDOMRect(editor.view, at, Math.min(at, editor.state.doc.content.size)),
    };
    return autoUpdate(reference, el, () => {
      void computePosition(reference, el, {
        placement: "bottom-start",
        strategy: "fixed",
        middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })],
      }).then(({ x, y }) => {
        el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      });
    });
  }, [editor, at]);

  useEffect(() => {
    if (at === null) return;
    const outside = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node)) setAt(null);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [at]);

  if (at === null) return null;
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={m.editor_emoji()}
      className="pop-motion fixed top-0 left-0 z-50 rounded-lg border border-line bg-raised p-2 shadow-pop"
    >
      <EmojiGrid onPick={close} onCancel={() => close(null)} />
    </div>,
    document.body,
  );
}
