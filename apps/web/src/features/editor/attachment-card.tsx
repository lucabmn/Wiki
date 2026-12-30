import { fileTypeLabel, formatBytes } from "@octavo/core/markdown";
import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import {
  DownloadSimple,
  File,
  FileDoc,
  FilePdf,
  FilePpt,
  FileText,
  FileXls,
  FileZip,
  type Icon,
} from "@phosphor-icons/react";
import type { ReactNode } from "react";

const ICONS: Record<string, Icon> = {
  PDF: FilePdf,
  DOC: FileDoc,
  DOCX: FileDoc,
  ODT: FileDoc,
  XLS: FileXls,
  XLSX: FileXls,
  ODS: FileXls,
  CSV: FileXls,
  PPT: FilePpt,
  PPTX: FilePpt,
  ODP: FilePpt,
  ZIP: FileZip,
  TXT: FileText,
  MD: FileText,
};

/** `share`: token of the public link the file is opened through. */
export const downloadUrl = (fileId: string, share?: string) =>
  `/api/files/${encodeURIComponent(fileId)}?${share ? `share=${share}&` : ""}download`;

export type AttachmentCardProps = {
  name: string;
  size: number | null;
  /** Null while the file is still uploading. */
  fileId: string | null;
  share?: string;
  /** Shown under the name instead of the size (progress, errors). */
  status?: ReactNode;
  /** Buttons at the end of the card (editor only). */
  actions?: ReactNode;
  selected?: boolean;
};

/**
 * A file on a page: type, name, size and download. Shared by the read view and the editor,
 * so it must not import Tiptap.
 */
export function AttachmentCard({
  name,
  size,
  fileId,
  share,
  status,
  actions,
  selected,
}: AttachmentCardProps) {
  const extension = fileTypeLabel(name);
  const TypeIcon = ICONS[extension] ?? File;
  // Extensions come back in upper case; "File" is the helper's word for a name without one.
  const type = extension === "File" ? m.editor_attachment_type_generic() : extension;
  return (
    <div className={cx("attachment-card", selected && "is-selected")} data-attachment="">
      <span className="attachment-icon" aria-hidden>
        <TypeIcon size={20} />
      </span>
      <span className="attachment-text">
        {fileId ? (
          <a href={downloadUrl(fileId, share)} download={name} className="attachment-name" draggable={false}>
            {name}
          </a>
        ) : (
          <span className="attachment-name">{name}</span>
        )}
        <span className="attachment-meta">
          {status ?? (size !== null ? m.editor_attachment_meta({ type, size: formatBytes(size) }) : type)}
        </span>
      </span>
      {actions}
      {fileId ? (
        <a
          href={downloadUrl(fileId, share)}
          download={name}
          aria-label={m.editor_attachment_download_aria({ name })}
          title={m.editor_attachment_download()}
          className="attachment-action"
          draggable={false}
        >
          <DownloadSimple size={16} />
        </a>
      ) : null}
    </div>
  );
}
