import type { TiptapNode } from "@octavo/core/markdown";
import { m } from "@octavo/i18n/messages";
import type { Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { BlockHandle } from "./block-handle.tsx";
import { LinkCard } from "./bubble-menu.tsx";
import { linksToChips } from "./chip-doc.ts";
import { ChipPanel } from "./chip-panel.tsx";
import { EmojiPanel } from "./emoji-panel.tsx";
import { pageExtensions } from "./extensions.ts";
import { LinkPanel } from "./link-ui.tsx";
import { ShortcutsDialog } from "./shortcuts-dialog.tsx";
import { StartingPoints } from "./starting-points.tsx";
import { SuggestionList } from "./suggestion-list.tsx";
import { TableControls } from "./table-menu.tsx";
import { EditorToolbar } from "./toolbar.tsx";
import "./editor.css";

export type PageEditorProps = {
  pageId: string;
  content: TiptapNode;
  onChange: (editor: Editor) => void;
  onReady: (editor: Editor | null) => void;
  /** Shown until the editor is mounted (the read view, so nothing moves). */
  fallback: ReactNode;
  /** Where the toolbar goes on wide screens (a sticky bar under the top bar). */
  toolbarSlot: HTMLElement | null;
  /** Put the cursor at the start once mounted (a new, empty page). */
  autofocus?: boolean;
};

const PHONE = "(max-width: 767px)";

function usePhone() {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(PHONE);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia(PHONE).matches,
    () => false,
  );
}

/** Distance between the layout viewport's bottom and the visible one (the on-screen keyboard). */
function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => setInset(Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop));
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  return inset;
}

function PhoneToolbar({ editor, pageId }: { editor: Editor; pageId: string }) {
  const inset = useKeyboardInset();
  return createPortal(
    <div className="editor-toolbar-dock" style={{ bottom: inset }}>
      <EditorToolbar editor={editor} pageId={pageId} layout="bottom" />
    </div>,
    document.body,
  );
}

/** The page body made editable in place: same typography as the read view, plus toolbar and handles. */
export default function PageEditor({
  pageId,
  content,
  onChange,
  onReady,
  fallback,
  toolbarSlot,
  autofocus,
}: PageEditorProps) {
  const extensions = useMemo(() => pageExtensions(pageId), [pageId]);
  // Only the first content counts; the editor owns the document from then on.
  const [initial] = useState(() => linksToChips(content));
  const surface = useRef<HTMLDivElement>(null);
  const phone = usePhone();
  const editor = useEditor({
    extensions,
    content: initial,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    autofocus: autofocus ? "start" : false,
    editorProps: {
      attributes: {
        class: "prose-octavo",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": m.editor_content_aria(),
        spellcheck: "true",
      },
    },
    onUpdate: ({ editor: e }) => onChange(e),
  });

  useEffect(() => {
    onReady(editor);
    return () => onReady(null);
  }, [editor, onReady]);

  if (!editor) return <>{fallback}</>;
  const ctx = { pageId };
  return (
    <>
      {phone ? (
        <PhoneToolbar editor={editor} pageId={pageId} />
      ) : toolbarSlot ? (
        createPortal(<EditorToolbar editor={editor} pageId={pageId} layout="top" />, toolbarSlot)
      ) : null}
      <div ref={surface} className="editor-surface">
        <EditorContent editor={editor} />
        <StartingPoints editor={editor} pageId={pageId} />
        {phone ? null : <BlockHandle editor={editor} ctx={ctx} surface={surface} />}
        <TableControls editor={editor} surface={surface} />
      </div>
      <LinkCard editor={editor} />
      <LinkPanel editor={editor} />
      <EmojiPanel editor={editor} />
      <ChipPanel editor={editor} pageId={pageId} />
      <SuggestionList />
      <ShortcutsDialog editor={editor} />
    </>
  );
}
