import type { TiptapNode } from "@octavo/core/markdown";
import { m } from "@octavo/i18n/messages";
import { useSyncExternalStore } from "react";
import { reasonMessage } from "#/lib/errors.ts";
import { formatNumber } from "#/lib/format.ts";

/** The JSON `POST /api/files` returns. */
export type UploadedFile = {
  id: string;
  url: string;
  name: string;
  mimeType: string;
  size: number;
  width: number | null;
  height: number | null;
};

export type UploadState =
  | { status: "uploading"; progress: number }
  | { status: "error"; message: string; retryable: boolean }
  | { status: "done" };

type Job = { file: File; pageId: string; onDone: (file: UploadedFile) => void; state: UploadState };

const jobs = new Map<string, Job>();
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setState(id: string, state: UploadState) {
  const job = jobs.get(id);
  if (!job) return;
  job.state = state;
  emit();
}

/** A failed upload; refusals (wrong type, too large, no access) will fail again, so they are not retried. */
class UploadError extends Error {
  retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.retryable = retryable;
  }
}

export type Refusal = { message?: string; data?: { reason?: unknown; maxMb?: unknown; ext?: unknown } };

/** Our text for a refused upload, by its reason; the server's English text only for a reason without one. */
export function refusalMessage(status: number, body: Refusal | null): string {
  const data = body?.data;
  switch (data?.reason) {
    case "upload.empty":
      return m.editor_upload_error_empty();
    case "upload.too_large":
      if (typeof data.maxMb === "number")
        return m.editor_upload_error_too_large({ max: formatNumber(data.maxMb) });
      break;
    case "upload.type_blocked":
      if (typeof data.ext === "string") return m.editor_upload_error_type_blocked({ ext: data.ext });
      break;
    case "upload.type_unsupported":
      return m.editor_upload_error_type_unsupported();
    case "upload.svg_invalid":
      return m.editor_upload_error_svg_invalid();
    case "upload.image_damaged":
      return m.editor_upload_error_image_damaged();
    case "upload.storage_unavailable":
      return m.editor_upload_error_storage();
  }
  const known = reasonMessage(data);
  if (known) return known;
  if (status === 429) return m.common_error_rate_limited();
  if (status >= 500 || !body?.message) return m.editor_upload_error_status({ status });
  return body.message;
}

/** Uploads with progress (fetch has no upload progress yet, so this uses XHR). */
export function sendFile(
  file: File,
  pageId: string,
  onProgress: (fraction: number) => void,
): Promise<UploadedFile> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/files");
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      const body = xhr.response as (UploadedFile & Refusal) | null;
      if (xhr.status === 201 && body?.id) resolve(body);
      else {
        const retryable = xhr.status >= 500 || xhr.status === 408 || xhr.status === 429;
        reject(new UploadError(refusalMessage(xhr.status, body), retryable));
      }
    };
    xhr.onerror = () => reject(new UploadError(m.editor_upload_error_network(), true));
    const form = new FormData();
    form.append("file", file);
    form.append("pageId", pageId);
    xhr.send(form);
  });
}

function run(id: string) {
  const job = jobs.get(id);
  if (!job) return;
  setState(id, { status: "uploading", progress: 0 });
  sendFile(job.file, job.pageId, (progress) => setState(id, { status: "uploading", progress }))
    .then((uploaded) => {
      setState(id, { status: "done" });
      job.onDone(uploaded);
      jobs.delete(id);
    })
    .catch((error: unknown) =>
      setState(id, {
        status: "error",
        message: error instanceof Error ? error.message : m.editor_upload_error(),
        retryable: error instanceof UploadError ? error.retryable : true,
      }),
    );
}

/** Starts a tracked upload; node views read its progress with `useUploadState(id)`. */
export function startUpload(id: string, file: File, pageId: string, onDone: (file: UploadedFile) => void) {
  jobs.set(id, { file, pageId, onDone, state: { status: "uploading", progress: 0 } });
  run(id);
}

export const retryUpload = (id: string) => run(id);

export const cancelUpload = (id: string) => {
  jobs.delete(id);
  emit();
};

export function useUploadState(id: string | null): UploadState | null {
  return useSyncExternalStore(
    subscribe,
    () => (id ? (jobs.get(id)?.state ?? null) : null),
    () => null,
  );
}

/** True while any image or file in the document is still uploading. */
export function hasPendingUploads(doc: TiptapNode): boolean {
  if (doc.attrs?.uploadId) return true;
  return (doc.content ?? []).some(hasPendingUploads);
}

/** The document as it should be saved: unfinished uploads (local previews, files without an id) are left out. */
export function withoutPendingUploads(doc: TiptapNode): TiptapNode {
  if (!doc.content) return doc;
  const content = doc.content
    // A replaced image keeps its old file until the new one is stored.
    .filter((child) => !child.attrs?.uploadId || child.attrs.fileId)
    .map((child) => {
      const next = withoutPendingUploads(child);
      if (!next.attrs || !("uploadId" in next.attrs)) return next;
      const { uploadId: _drop, ...attrs } = next.attrs;
      return { ...next, attrs };
    });
  return { ...doc, content };
}
