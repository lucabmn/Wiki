import { autoUpdate, computePosition, flip, offset, shift } from "@floating-ui/dom";
import { m } from "@octavo/i18n/messages";
import { type Editor, Extension, getMarkRange, posToDOMRect } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LinkPicker, type PickedLink } from "./link-picker.tsx";
import { pageLinkId } from "./links.ts";
import { onEditorUi, requestEditorUi } from "./ui-events.ts";

type Range = { from: number; to: number };

const markKey = new PluginKey<DecorationSet>("linkTarget");

/** Keeps the text a link is being made for visibly selected while focus is in the link field. */
export const LinkTarget = Extension.create({
  name: "linkTarget",
  addKeyboardShortcuts() {
    return {
      "Mod-k": () => {
        requestEditorUi("link");
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: markKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, old) {
            const meta = tr.getMeta(markKey) as Range | null | undefined;
            if (meta === null) return DecorationSet.empty;
            if (meta)
              return meta.from === meta.to
                ? DecorationSet.empty
                : DecorationSet.create(tr.doc, [
                    Decoration.inline(meta.from, meta.to, { class: "link-target" }),
                  ]);
            return old.map(tr.mapping, tr.doc);
          },
        },
        props: { decorations: (state) => markKey.getState(state) },
      }),
    ];
  },
});

/** Range a link applies to: the selection, or the whole link the cursor is in. */
function linkRange(editor: Editor): Range {
  const { from, to, empty } = editor.state.selection;
  if (empty && editor.isActive("link")) {
    const range = getMarkRange(editor.state.doc.resolve(from), editor.schema.marks.link!);
    if (range) return range;
  }
  return { from, to };
}

/** Links the range, or inserts the title as a link when nothing is selected; the cursor ends after it. */
export function applyLink(editor: Editor, range: Range, link: PickedLink) {
  // Tiptap focuses a frame later; keys typed right after picking must already land in the text.
  editor.view.focus();
  const chain = editor.chain().focus().setTextSelection(range);
  if (range.from === range.to) {
    const title = link.title || link.href;
    chain
      .insertContent([
        { type: "text", text: title, marks: [{ type: "link", attrs: { href: link.href } }] },
        { type: "text", text: " " },
      ])
      .run();
    return;
  }
  chain.setLink({ href: link.href }).setTextSelection(range.to).run();
}

/** The link field, floating under the text it links; opened by the toolbar, Ctrl+K and the link card. */
export function LinkPanel({ editor }: { editor: Editor }) {
  const [target, setTarget] = useState<{ range: Range; initial: string } | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(
    () =>
      onEditorUi("link", () => {
        if (!editor.isEditable) return;
        const range = linkRange(editor);
        const href = (editor.getAttributes("link").href as string | undefined) ?? "";
        editor.view.dispatch(editor.state.tr.setMeta(markKey, range));
        setTarget({ range, initial: href && !pageLinkId(href) ? href : "" });
      }),
    [editor],
  );

  const close = (refocus: boolean) => {
    if (!editor.isDestroyed) {
      editor.view.dispatch(editor.state.tr.setMeta(markKey, null));
      if (refocus) editor.view.focus();
      if (refocus && target) editor.chain().focus().setTextSelection(target.range).run();
    }
    setTarget(null);
  };

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el || !target) return;
    const reference = {
      getBoundingClientRect: () =>
        posToDOMRect(
          editor.view,
          target.range.from,
          Math.min(target.range.to, editor.state.doc.content.size),
        ),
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
  }, [editor, target]);

  useEffect(() => {
    if (!target) return;
    const outside = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  });

  if (!target) return null;
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={m.editor_link()}
      className="pop-motion fixed top-0 left-0 z-50 rounded-lg border border-line bg-raised shadow-pop"
    >
      <LinkPicker
        initial={target.initial}
        onCancel={() => close(true)}
        onPick={(link) => {
          editor.view.dispatch(editor.state.tr.setMeta(markKey, null));
          applyLink(editor, target.range, link);
          setTarget(null);
        }}
      />
    </div>,
    document.body,
  );
}
