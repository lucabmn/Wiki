import { markdownToTiptap } from "@octavo/core/markdown";
import { m } from "@octavo/i18n/messages";
import { type Editor, Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { linksToChips } from "./chip-doc.ts";
import { cleanPastedHtml, htmlHasText } from "./paste.ts";
import { startUpload, type UploadedFile } from "./uploads.ts";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/svg+xml"];
const isImage = (file: File) => IMAGE_TYPES.includes(file.type);

/** Natural pixel size of a local image, so the placeholder already has the final aspect ratio. */
function measure(url: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** Position of the node carrying `uploadId`, if it is still in the document. */
function findUpload(editor: Editor, uploadId: string): number | null {
  let found: number | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.attrs.uploadId === uploadId) found = pos;
    return true;
  });
  return found;
}

/** Writes the server's answer into the placeholder node; not an undo step of its own. */
function finishUpload(
  editor: Editor,
  uploadId: string,
  attrs: (file: UploadedFile) => Record<string, unknown>,
) {
  return (uploaded: UploadedFile) => {
    if (editor.isDestroyed) return;
    const pos = findUpload(editor, uploadId);
    const node = pos === null ? null : editor.state.doc.nodeAt(pos);
    if (pos === null || !node) return;
    editor.view.dispatch(
      editor.state.tr
        .setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs(uploaded), uploadId: null })
        .setMeta("addToHistory", false),
    );
  };
}

/**
 * Where a new block goes: an empty paragraph at `pos` is replaced, otherwise the block lands at `pos`
 * (splitting the paragraph when it is in the middle of text).
 */
function blockRange(editor: Editor, pos: number): number | { from: number; to: number } {
  const at = Math.min(pos, editor.state.doc.content.size);
  const $at = editor.state.doc.resolve(at);
  const parent = $at.parent;
  if ($at.depth > 0 && parent.type.name === "paragraph" && parent.content.size === 0)
    return { from: $at.before(), to: $at.after() };
  return at;
}

async function insertUpload(editor: Editor, file: File, pageId: string, pos: number) {
  const uploadId = crypto.randomUUID();
  if (isImage(file)) {
    const preview = URL.createObjectURL(file);
    const size = await measure(preview);
    if (editor.isDestroyed) return;
    editor
      .chain()
      .focus()
      .insertContentAt(blockRange(editor, pos), {
        type: "image",
        attrs: { src: preview, uploadId, width: size?.width ?? null, height: size?.height ?? null },
      })
      .run();
    startUpload(
      uploadId,
      file,
      pageId,
      finishUpload(editor, uploadId, (uploaded) => {
        // The server copy is loaded by now or soon; the preview is no longer needed.
        window.setTimeout(() => URL.revokeObjectURL(preview), 30_000);
        return {
          src: uploaded.url,
          fileId: uploaded.id,
          width: uploaded.width ?? size?.width ?? null,
          height: uploaded.height ?? size?.height ?? null,
        };
      }),
    );
    return;
  }
  editor
    .chain()
    .focus()
    .insertContentAt(blockRange(editor, pos), {
      type: "attachment",
      attrs: { uploadId, name: file.name || m.editor_attachment_untitled(), size: file.size },
    })
    .run();
  startUpload(
    uploadId,
    file,
    pageId,
    finishUpload(editor, uploadId, (uploaded) => ({
      fileId: uploaded.id,
      name: uploaded.name,
      size: uploaded.size,
    })),
  );
}

/** Uploads files at a document position: images as image blocks, everything else as file blocks. */
export async function uploadFiles(editor: Editor, files: File[], pageId: string, pos?: number) {
  let at = pos ?? editor.state.selection.to;
  for (const file of files) {
    await insertUpload(editor, file, pageId, at);
    at = editor.state.selection.to;
  }
}

/**
 * Swaps the file behind an existing image, keeping its size, alignment, caption and alt text.
 * The old picture stays (and stays saved) with a progress bar until the new one is stored.
 */
export function replaceImage(editor: Editor, pos: number, file: File, pageId: string) {
  const node = editor.state.doc.nodeAt(pos);
  if (node?.type.name !== "image" || !isImage(file)) return;
  const uploadId = crypto.randomUUID();
  editor.view.dispatch(
    editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, uploadId }).setMeta("addToHistory", false),
  );
  startUpload(
    uploadId,
    file,
    pageId,
    finishUpload(editor, uploadId, (uploaded) => ({
      src: uploaded.url,
      fileId: uploaded.id,
      width: uploaded.width,
      height: uploaded.height,
    })),
  );
}

/** Opens the system file picker and hands what the person chose to `onFiles`. */
export function chooseFiles(
  onFiles: (files: File[]) => void,
  options: { accept?: string; multiple?: boolean },
) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = options.multiple ?? true;
  if (options.accept) input.accept = options.accept;
  input.onchange = () => {
    const files = [...(input.files ?? [])];
    if (files.length) onFiles(files);
  };
  input.click();
}

/** Opens the system file picker and uploads what the person chose at the cursor. */
export function pickFiles(editor: Editor, pageId: string, accept?: string) {
  // Remember where the cursor was: the picker steals focus and the selection may move meanwhile.
  const at = editor.state.selection.to;
  chooseFiles((files) => void uploadFiles(editor, files, pageId, at), { accept });
}

/** Plain text that is very likely Markdown (headings, lists, fences, tables, quotes, links). */
export function looksLikeMarkdown(text: string): boolean {
  return /^(#{1,6} |[-*+] |\d+\. |> |```|\|.+\||- \[[ xX]\] )|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)/m.test(text);
}

/** Paste and drop: files upload; foreign HTML is cleaned; plain-text Markdown becomes formatted content. */
export const FileHandling = Extension.create<{ pageId: string }>({
  name: "fileHandling",
  addOptions() {
    return { pageId: "" };
  },
  addProseMirrorPlugins() {
    const { editor } = this;
    const { pageId } = this.options;
    return [
      new Plugin({
        key: new PluginKey("fileHandling"),
        props: {
          transformPastedHTML: (html) => cleanPastedHtml(html),
          handlePaste(view, event) {
            const files = [...(event.clipboardData?.files ?? [])];
            const html = event.clipboardData?.getData("text/html");
            // Office apps put a picture of the selection next to the HTML; the HTML is what people mean.
            if (files.length && (!html || !htmlHasText(html))) {
              event.preventDefault();
              void uploadFiles(editor, files, pageId);
              return true;
            }
            const text = event.clipboardData?.getData("text/plain") ?? "";
            if (html || !text || !looksLikeMarkdown(text)) return false;
            if (editor.isActive("codeBlock")) return false;
            const doc = linksToChips(markdownToTiptap(text));
            editor
              .chain()
              .focus()
              .insertContentAt(view.state.selection, doc.content ?? [])
              .run();
            return true;
          },
          handleDrop(view, event, _slice, moved) {
            if (moved) return false;
            const files = [...(event.dataTransfer?.files ?? [])];
            if (!files.length) return false;
            event.preventDefault();
            const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
            void uploadFiles(editor, files, pageId, pos);
            return true;
          },
        },
      }),
    ];
  },
});
