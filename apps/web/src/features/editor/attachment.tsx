import { m } from "@octavo/i18n/messages";
import { mergeAttributes, Node } from "@tiptap/core";
import { type NodeViewProps, NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import { ArrowClockwise, WarningCircle, X } from "@phosphor-icons/react";
import { AttachmentCard } from "./attachment-card.tsx";
import { formatPercent } from "./ui.tsx";
import { cancelUpload, retryUpload, useUploadState } from "./uploads.ts";

function AttachmentView({ node, selected, deleteNode, editor }: NodeViewProps) {
  const { fileId, name, size, uploadId } = node.attrs as {
    fileId: string | null;
    name: string | null;
    size: number | null;
    uploadId: string | null;
  };
  const upload = useUploadState(uploadId);
  const remove = () => {
    if (uploadId) cancelUpload(uploadId);
    deleteNode();
    editor.commands.focus();
  };

  let status = null;
  if (upload?.status === "uploading")
    status = (
      <span className="flex items-center gap-2">
        <progress
          max={1}
          value={upload.progress}
          aria-label={m.editor_upload_progress_aria()}
          className="upload-progress h-1.5 w-28"
        />
        <span className="tabular-nums">{formatPercent(upload.progress)}</span>
      </span>
    );
  else if (upload?.status === "error")
    status = (
      <span role="alert" className="flex items-center gap-1.5 text-danger">
        <WarningCircle size={14} weight="fill" /> {upload.message}
      </span>
    );
  else if (uploadId) status = m.editor_upload_stopped();

  return (
    <NodeViewWrapper data-drag-handle="" contentEditable={false}>
      <AttachmentCard
        name={name || m.editor_attachment_untitled()}
        size={size}
        fileId={uploadId ? null : fileId}
        status={status}
        selected={selected && editor.isEditable}
        actions={
          editor.isEditable ? (
            <>
              {upload?.status === "error" && upload.retryable && uploadId ? (
                <button
                  type="button"
                  onClick={() => retryUpload(uploadId)}
                  className="attachment-action"
                  aria-label={m.editor_upload_retry_aria()}
                  title={m.editor_upload_retry()}
                >
                  <ArrowClockwise size={16} />
                </button>
              ) : null}
              <button
                type="button"
                onClick={remove}
                className="attachment-action"
                aria-label={uploadId ? m.editor_upload_cancel_aria() : m.editor_attachment_remove_aria()}
                title={uploadId ? m.common_cancel() : m.editor_remove()}
              >
                <X size={16} />
              </button>
            </>
          ) : null
        }
      />
    </NodeViewWrapper>
  );
}

/**
 * A downloadable file (PDF, Office, archives). `uploadId` exists only while uploading and is never saved;
 * Markdown keeps it as a link on its own line to `/api/files/<id>`.
 */
export const Attachment = Node.create({
  name: "attachment",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      fileId: { default: null, rendered: false, parseHTML: (el) => el.getAttribute("data-file-id") },
      name: { default: null, rendered: false, parseHTML: (el) => el.getAttribute("data-name") },
      size: {
        default: null,
        rendered: false,
        parseHTML: (el) => {
          const n = Number(el.getAttribute("data-size"));
          return Number.isInteger(n) && n >= 0 ? n : null;
        },
      },
      uploadId: { default: null, rendered: false, keepOnSplit: false },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-attachment][data-file-id]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-attachment": "",
        "data-file-id": node.attrs.fileId,
        "data-name": node.attrs.name,
        "data-size": node.attrs.size,
      }),
      node.attrs.name ?? m.editor_attachment_untitled(),
    ];
  },

  renderText({ node }) {
    return String(node.attrs.name ?? m.editor_attachment_untitled());
  },

  addNodeView() {
    return ReactNodeViewRenderer(AttachmentView);
  },
});
