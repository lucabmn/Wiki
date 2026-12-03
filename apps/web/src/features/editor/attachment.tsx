import { mergeAttributes, Node } from "@tiptap/core";
import { type NodeViewProps, NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import { ArrowClockwise, WarningCircle, X } from "@phosphor-icons/react";
import { AttachmentCard } from "./attachment-card.tsx";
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
          aria-label="Upload progress"
          className="upload-progress h-1.5 w-28"
        />
        <span className="tabular-nums">{Math.round(upload.progress * 100)}%</span>
      </span>
    );
  else if (upload?.status === "error")
    status = (
      <span role="alert" className="flex items-center gap-1.5 text-danger">
        <WarningCircle size={14} weight="fill" /> {upload.message}
      </span>
    );
  else if (uploadId) status = "Upload stopped";

  return (
    <NodeViewWrapper data-drag-handle="" contentEditable={false}>
      <AttachmentCard
        name={name || "File"}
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
                  aria-label="Retry upload"
                  title="Retry"
                >
                  <ArrowClockwise size={16} />
                </button>
              ) : null}
              <button
                type="button"
                onClick={remove}
                className="attachment-action"
                aria-label={uploadId ? "Cancel upload" : "Remove file"}
                title={uploadId ? "Cancel" : "Remove"}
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
      node.attrs.name ?? "File",
    ];
  },

  renderText({ node }) {
    return String(node.attrs.name ?? "File");
  },

  addNodeView() {
    return ReactNodeViewRenderer(AttachmentView);
  },
});
