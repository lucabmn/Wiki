import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { Spinner } from "@octavo/ui/spinner";
import { useState } from "react";
import { timeAgo } from "#/lib/format.ts";

export type ConflictInfo = { by: string | null; at: Date };

/**
 * Someone saved while you were editing. Nothing is lost either way: overwriting keeps their
 * version in the history, and loading theirs offers to copy yours first.
 */
export function ConflictDialog({
  open,
  onOpenChange,
  info,
  onOverwrite,
  onLoadTheirs,
  onCopyMine,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  info: ConflictInfo | null;
  onOverwrite: () => Promise<void>;
  onLoadTheirs: () => void;
  onCopyMine: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Someone else saved this page"
      description={
        info
          ? `${info.by ?? "Someone"} saved a newer version ${timeAgo(info.at)}, while you were editing. Your changes are still here and have not been saved.`
          : "A newer version was saved while you were editing. Your changes are still here and have not been saved."
      }
      footer={
        <>
          <Button variant="ghost" onClick={onLoadTheirs} disabled={busy}>
            Load their version
          </Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onOverwrite();
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <Spinner size={14} /> : null}
            Keep mine
          </Button>
        </>
      }
    >
      <ul className="space-y-2 text-sm text-muted">
        <li>
          <span className="font-medium text-fg">Keep mine</span> saves your text on top. Their version stays
          in the version history.
        </li>
        <li>
          <span className="font-medium text-fg">Load their version</span> replaces your unsaved changes.{" "}
          <button
            type="button"
            className="text-fg underline decoration-line-strong underline-offset-2 hover:decoration-mark"
            onClick={() => void onCopyMine().then(() => setCopied(true))}
          >
            {copied ? "Copied your version as Markdown" : "Copy your version first"}
          </button>
        </li>
      </ul>
    </Dialog>
  );
}
