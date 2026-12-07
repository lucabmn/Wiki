import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { Spinner } from "@octavo/ui/spinner";
import { type ReactNode, useState } from "react";
import { timeAgo } from "#/lib/format.ts";

export type ConflictInfo = { by: string | null; at: Date };

const strong = ({ children }: { children?: ReactNode }) => (
  <span className="font-medium text-fg">{children}</span>
);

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
      title={m.page_conflict_title()}
      description={
        !info
          ? m.page_conflict_description_unknown()
          : info.by
            ? m.page_conflict_description_by({ name: info.by, when: timeAgo(info.at) })
            : m.page_conflict_description_someone({ when: timeAgo(info.at) })
      }
      footer={
        <>
          <Button variant="ghost" onClick={onLoadTheirs} disabled={busy}>
            {m.page_conflict_load_theirs()}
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
            {m.page_conflict_keep_mine()}
          </Button>
        </>
      }
    >
      <ul className="space-y-2 text-sm text-muted">
        <li>
          <ParaglideMessage message={m.page_conflict_keep_mine_help} markup={{ strong }} />
        </li>
        <li>
          <ParaglideMessage message={m.page_conflict_load_theirs_help} markup={{ strong }} />{" "}
          <button
            type="button"
            className="text-fg underline decoration-line-strong underline-offset-2 hover:decoration-mark"
            onClick={() => void onCopyMine().then(() => setCopied(true))}
          >
            {copied ? m.page_conflict_copied_mine() : m.page_conflict_copy_mine()}
          </button>
        </li>
      </ul>
    </Dialog>
  );
}
