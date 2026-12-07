import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import {
  ArrowClockwise,
  ArrowsClockwise,
  TextAlignCenter,
  TextAlignLeft,
  TextAlignRight,
  Trash,
  WarningCircle,
} from "@phosphor-icons/react";
import { type NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { type KeyboardEvent, type PointerEvent, useCallback, useRef, useState } from "react";
import { IMAGE_ACCEPT } from "./actions.ts";
import { chooseFiles, replaceImage } from "./file-handling.ts";
import { formatPercent, ToolButton, ToolDivider, useRovingFocus } from "./ui.tsx";
import { cancelUpload, retryUpload, useUploadState } from "./uploads.ts";

const PRESETS = [
  { label: m.editor_image_size_small_short, name: m.editor_image_size_small, size: 33 },
  { label: m.editor_image_size_medium_short, name: m.editor_image_size_medium, size: 50 },
  { label: m.editor_image_size_large_short, name: m.editor_image_size_large, size: 75 },
  { label: m.editor_image_size_full_short, name: m.editor_image_size_full, size: null },
] as const;

const ALIGN = [
  { value: "left", label: m.editor_image_align_left, icon: TextAlignLeft },
  { value: null, label: m.editor_image_align_center, icon: TextAlignCenter },
  { value: "right", label: m.editor_image_align_right, icon: TextAlignRight },
] as const;

const clampSize = (value: number) => Math.min(100, Math.max(10, Math.round(value / 5) * 5));
const str = (value: unknown) => (typeof value === "string" ? value : "");

type Attrs = {
  src: string | null;
  alt: string | null;
  title: string | null;
  width: number | null;
  height: number | null;
  size: number | null;
  align: "left" | "right" | null;
  fileId: string | null;
  uploadId: string | null;
};

/** Image in the editor: upload progress and retry, resize, size and alignment, alt text, caption, replace. */
export function ImageView({ node, updateAttributes, deleteNode, selected, editor, getPos }: NodeViewProps) {
  const { src, alt, title, width, height, size, align, fileId, uploadId } = node.attrs as Attrs;
  const upload = useUploadState(uploadId);
  const figureRef = useRef<HTMLElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const onBarKey = useRovingFocus(bar);
  const [dragSize, setDragSize] = useState<number | null>(null);
  const [altOpen, setAltOpen] = useState(false);
  const editable = editor.isEditable;
  const shown = dragSize ?? size;
  const focusOnMount = useCallback((el: HTMLInputElement | null) => el?.focus(), []);
  const pageId = (
    editor.extensionManager.extensions.find((e) => e.name === "fileHandling")?.options as
      | { pageId?: string }
      | undefined
  )?.pageId;

  const startResize = (side: "left" | "right") => (event: PointerEvent<HTMLButtonElement>) => {
    const figure = figureRef.current;
    const column = figure?.parentElement;
    if (!figure || !column) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = figure.getBoundingClientRect().width;
    const columnWidth = column.getBoundingClientRect().width;
    // A centred image grows on both sides, so each handle moves half the width change.
    const factor = align ? 1 : 2;
    let latest = shown ?? 100;
    const move = (e: globalThis.PointerEvent) => {
      const delta = (side === "right" ? e.clientX - startX : startX - e.clientX) * factor;
      latest = clampSize(((startWidth + delta) / columnWidth) * 100);
      setDragSize(latest);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      setDragSize(null);
      updateAttributes({ size: latest >= 100 ? null : latest, ...(latest >= 100 ? { align: null } : {}) });
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  const keyResize = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.key === "ArrowRight" ? 5 : event.key === "ArrowLeft" ? -5 : 0;
    if (!step) return;
    event.preventDefault();
    const next = clampSize((size ?? 100) + step);
    updateAttributes({ size: next >= 100 ? null : next });
  };

  const replace = () => {
    if (!pageId) return;
    chooseFiles(
      ([file]) => {
        const pos = getPos();
        if (file && typeof pos === "number") replaceImage(editor, pos, file, pageId);
      },
      { accept: IMAGE_ACCEPT, multiple: false },
    );
  };

  const uploading = upload?.status === "uploading";
  const failed = upload?.status === "error";
  // Replacing keeps the old file until the new one is stored; cancelling simply keeps it.
  const replacing = Boolean(uploadId && fileId);
  const busy = Boolean(uploadId);

  return (
    <NodeViewWrapper
      as="figure"
      ref={figureRef}
      data-image=""
      data-drag-handle=""
      data-align={align ?? undefined}
      className={cx("group/image relative", selected && editable && "is-selected")}
      style={shown ? { width: `${shown}%` } : undefined}
    >
      <div className="relative">
        {src ? (
          <img
            src={src}
            alt={str(alt)}
            width={width ?? undefined}
            height={height ?? undefined}
            draggable={false}
            className={cx(uploading && "opacity-60", failed && "opacity-40")}
          />
        ) : null}

        {uploading ? (
          <div className="absolute inset-x-3 bottom-3 flex items-center gap-3 rounded-md bg-raised/95 px-3 py-2 shadow-pop">
            <span className="text-xs text-muted">
              {replacing ? m.editor_image_replacing() : m.editor_image_uploading()}
            </span>
            <progress
              max={1}
              value={upload.progress}
              aria-label={m.editor_upload_progress_aria()}
              className="upload-progress h-1.5 flex-1"
            />
            <span className="w-9 text-right text-xs text-muted tabular-nums">
              {formatPercent(upload.progress)}
            </span>
          </div>
        ) : null}

        {failed || (busy && !upload) ? (
          <div
            role="alert"
            className="absolute inset-x-3 bottom-3 flex flex-wrap items-center gap-2 rounded-md border border-line bg-raised px-3 py-2 shadow-pop"
          >
            <WarningCircle size={16} weight="fill" className="text-danger" />
            <span className="min-w-0 flex-1 text-sm text-fg">
              {failed ? upload.message : m.editor_image_upload_stopped()}
            </span>
            {failed && upload.retryable && uploadId ? (
              <button
                type="button"
                onClick={() => retryUpload(uploadId)}
                className="inline-flex h-7 items-center gap-1.5 rounded-sm bg-ink px-2.5 text-xs font-medium text-on-ink"
              >
                <ArrowClockwise size={14} /> {m.editor_upload_retry()}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                if (uploadId) cancelUpload(uploadId);
                if (replacing) updateAttributes({ uploadId: null });
                else deleteNode();
              }}
              className="inline-flex h-7 items-center rounded-sm px-2 text-xs text-muted hover:bg-hover hover:text-fg"
            >
              {replacing ? m.editor_image_keep_old() : m.editor_remove()}
            </button>
          </div>
        ) : null}

        {editable && !busy ? (
          <>
            {(["left", "right"] as const).map((side) => (
              <button
                key={side}
                type="button"
                aria-label={m.editor_image_resize_aria({ width: formatPercent((shown ?? 100) / 100) })}
                onPointerDown={startResize(side)}
                onKeyDown={keyResize}
                className={cx(
                  "image-handle absolute top-1/2 -translate-y-1/2",
                  side === "left" ? "left-1.5" : "right-1.5",
                )}
              />
            ))}
            {dragSize !== null ? (
              <span className="absolute top-2 left-1/2 -translate-x-1/2 rounded-sm bg-ink px-2 py-0.5 text-xs font-medium text-on-ink tabular-nums">
                {formatPercent(dragSize / 100)}
              </span>
            ) : null}
          </>
        ) : null}
      </div>

      {editable && selected && !busy && dragSize === null ? (
        <div
          ref={bar}
          role="toolbar"
          aria-label={m.editor_image_toolbar_aria()}
          onKeyDown={onBarKey}
          contentEditable={false}
          className="image-toolbar absolute top-2 left-1/2 z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border border-line bg-raised p-1 whitespace-nowrap shadow-pop"
        >
          {PRESETS.map((preset) => (
            <ToolButton
              key={preset.size ?? "full"}
              label={preset.name()}
              text={preset.label()}
              active={size === preset.size}
              className="min-w-8 justify-center"
              onClick={() => updateAttributes({ size: preset.size, ...(preset.size ? {} : { align: null }) })}
            />
          ))}
          <ToolDivider />
          {ALIGN.map((a) => (
            <ToolButton
              key={a.value ?? "center"}
              label={a.label()}
              icon={<a.icon size={16} />}
              active={Boolean(size) && align === a.value}
              disabled={!size}
              onClick={() => updateAttributes({ align: a.value })}
            />
          ))}
          <ToolDivider />
          <ToolButton
            label={m.editor_image_alt()}
            text={m.editor_image_alt_short()}
            active={altOpen}
            onClick={() => setAltOpen((v) => !v)}
          />
          <ToolButton
            label={m.editor_image_replace()}
            icon={<ArrowsClockwise size={16} />}
            onClick={replace}
          />
          <ToolButton
            label={m.editor_image_delete()}
            icon={<Trash size={16} />}
            onClick={() => {
              deleteNode();
              editor.commands.focus();
            }}
          />
        </div>
      ) : null}

      {editable && altOpen ? (
        <label contentEditable={false} className="mt-2 block text-xs text-muted">
          {m.editor_image_alt()}
          <input
            ref={focusOnMount}
            defaultValue={str(alt)}
            placeholder={m.editor_image_alt_placeholder()}
            onChange={(e) => updateAttributes({ alt: e.target.value || null })}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape") {
                e.preventDefault();
                setAltOpen(false);
                editor.commands.focus();
              }
            }}
            className="mt-1 block h-8 w-full rounded-md border border-line bg-raised px-2.5 text-sm text-fg outline-none focus:border-line-strong"
          />
        </label>
      ) : null}

      {editable ? (
        title || selected ? (
          <input
            contentEditable={false}
            aria-label={m.editor_image_caption_aria()}
            value={str(title)}
            placeholder={m.editor_image_caption_placeholder()}
            onChange={(e) => updateAttributes({ title: e.target.value || null })}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                editor.commands.focus();
              }
            }}
            className="image-caption-input"
          />
        ) : null
      ) : title ? (
        <figcaption>{title}</figcaption>
      ) : null}
    </NodeViewWrapper>
  );
}
