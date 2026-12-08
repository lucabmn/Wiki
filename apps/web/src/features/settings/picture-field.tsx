import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { toast } from "@octavo/ui/toast";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useRef } from "react";
import { type Refusal, refusalMessage } from "#/features/editor/uploads.ts";

type Target = "me" | "workspace";

async function failure(res: Response): Promise<Error> {
  const body = (await res.json().catch(() => null)) as Refusal | null;
  if (body?.data?.reason === "upload.not_an_image") return new Error(m.settings_picture_error_type());
  return new Error(refusalMessage(res.status, body));
}

async function sendPicture(target: Target, file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  form.append("target", target);
  const res = await fetch("/api/avatars", { method: "POST", body: form });
  if (!res.ok) throw await failure(res);
  return ((await res.json()) as { url: string }).url;
}

async function deletePicture(target: Target): Promise<string | null> {
  const res = await fetch(`/api/avatars?target=${target}`, { method: "DELETE" });
  if (!res.ok) throw await failure(res);
  return ((await res.json()) as { url: string | null }).url;
}

/**
 * The picture of the person or of the workspace with its upload and remove buttons. `onChanged` gets the
 * URL shown from now on (null: none) and refreshes whatever displays it.
 */
export function PictureField({
  target,
  preview,
  removable,
  note,
  onChanged,
}: {
  target: Target;
  preview: ReactNode;
  /** There is a picture the person can take away. */
  removable: boolean;
  note?: ReactNode;
  onChanged: (url: string | null) => Promise<unknown> | void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: (file: File) => sendPicture(target, file),
    onSuccess: onChanged,
    onError: (error) =>
      toast.add({ title: m.settings_picture_toast_not_saved(), description: error.message, type: "error" }),
  });
  const remove = useMutation({
    mutationFn: () => deletePicture(target),
    onSuccess: onChanged,
    onError: (error) =>
      toast.add({ title: m.settings_picture_toast_not_removed(), description: error.message, type: "error" }),
  });
  const busy = upload.isPending || remove.isPending;

  return (
    <div className="flex items-center gap-4">
      {preview}
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              // Cleared so choosing the same file again fires a change.
              event.currentTarget.value = "";
              if (file) upload.mutate(file);
            }}
          />
          <Button size="sm" disabled={busy} onClick={() => input.current?.click()}>
            {removable ? m.settings_picture_change() : m.settings_picture_upload()}
          </Button>
          {removable ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => remove.mutate()}>
              {m.settings_picture_remove()}
            </Button>
          ) : null}
        </div>
        {note ? <p className="text-sm text-muted">{note}</p> : null}
      </div>
    </div>
  );
}
