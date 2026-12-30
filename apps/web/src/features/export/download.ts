import { m } from "@octavo/i18n/messages";
import { toast } from "@octavo/ui/toast";
import { errorMessage, reasonMessage } from "#/lib/errors.ts";

/** Saves a file the browser already has. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function get(url: string): Promise<Response> {
  const response = await fetch(url);
  if (response.ok) return response;
  const body = (await response.json().catch(() => null)) as { data?: unknown } | null;
  throw new Error(reasonMessage(body?.data) ?? m.common_error_generic());
}

const failed = (error: unknown) =>
  toast.add({
    type: "error",
    title: m.export_failed(),
    description: errorMessage(error, error instanceof Error && error.message ? error.message : undefined),
  });

/** Name from `Content-Disposition`, which this app always sends in its UTF-8 form. */
const nameOf = (response: Response) => {
  const encoded = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get("content-disposition") ?? "")?.[1];
  return encoded ? decodeURIComponent(encoded) : "Octavo.docx";
};

/** The page as a Word file. Pictures are converted on the server, so this can take a few seconds. */
export async function downloadWord(pageId: string) {
  const notice = toast.add({ title: m.export_preparing(), timeout: 0 });
  try {
    const response = await get(`/api/export/pages/${encodeURIComponent(pageId)}`);
    saveBlob(await response.blob(), nameOf(response));
  } catch (error) {
    failed(error);
  } finally {
    toast.close(notice);
  }
}

/** A space as a ZIP, saved by the browser while the server still writes it. */
export async function downloadSpace(spaceId: string) {
  const url = `/api/export/spaces/${encodeURIComponent(spaceId)}`;
  try {
    await get(`${url}?check`);
  } catch (error) {
    failed(error);
    return;
  }
  const a = document.createElement("a");
  a.href = url;
  a.download = "";
  a.click();
  toast.add({ title: m.export_space_started() });
}
