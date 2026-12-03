import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { IconButton } from "@octavo/ui/icon-button";
import { Menu, MenuItem, MenuSeparator } from "@octavo/ui/menu";
import { toast } from "@octavo/ui/toast";
import { Tooltip } from "@octavo/ui/tooltip";
import {
  ClockCounterClockwise,
  DotsThree,
  DownloadSimple,
  FileMd,
  LinkSimple,
  Star,
  Trash,
} from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { orpc } from "#/lib/orpc.ts";

export function FavoriteButton({ id, on }: { id: string; on: boolean }) {
  const queryClient = useQueryClient();
  const pageKey = orpc.page.get.queryKey({ input: { id } });
  const mutation = useMutation(
    orpc.page.setFavorite.mutationOptions({
      onMutate: ({ on: next }) => {
        queryClient.setQueryData(pageKey, (old) => (old ? { ...old, isFavorite: next } : old));
      },
      onSettled: () => {
        void queryClient.invalidateQueries({ queryKey: pageKey });
        void queryClient.invalidateQueries({ queryKey: orpc.me.key() });
      },
      onError: (_error, { on: next }) => {
        queryClient.setQueryData(pageKey, (old) => (old ? { ...old, isFavorite: !next } : old));
        toast.add({ title: "Could not update favorites.", type: "error" });
      },
    }),
  );
  const label = on ? "Remove from favorites" : "Add to favorites";
  return (
    <Tooltip content={label}>
      <IconButton label={label} aria-pressed={on} onClick={() => mutation.mutate({ id, on: !on })}>
        <Star size={18} weight={on ? "fill" : "regular"} className={on ? "text-mark-strong" : undefined} />
      </IconButton>
    </Tooltip>
  );
}

export type OverflowProps = {
  canEdit: boolean;
  title: string;
  markdown: () => string;
  onHistory: () => void;
  onTrash: () => Promise<void>;
};

const fileName = (title: string) =>
  `${
    (title || "untitled")
      .replace(/[\\/:*?"<>|]+/g, " ")
      .trim()
      .slice(0, 80) || "untitled"
  }.md`;

async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.add({ title: done });
  } catch {
    toast.add({
      type: "error",
      title: "Could not copy",
      description: "Your browser blocked clipboard access.",
    });
  }
}

/** Overflow menu: share, export, history and trash. */
export function PageOverflow({ canEdit, title, markdown, onHistory, onTrash }: OverflowProps) {
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [trashing, setTrashing] = useState(false);
  const withTitle = () => `# ${title || "Untitled"}\n\n${markdown()}`;
  return (
    <>
      <Menu
        align="end"
        trigger={
          <IconButton label="More actions">
            <DotsThree size={18} weight="bold" />
          </IconButton>
        }
      >
        <MenuItem
          icon={<LinkSimple size={16} />}
          onClick={() => void copy(window.location.href.split("?")[0] ?? "", "Link copied")}
        >
          Copy link
        </MenuItem>
        <MenuItem icon={<FileMd size={16} />} onClick={() => void copy(withTitle(), "Copied as Markdown")}>
          Copy as Markdown
        </MenuItem>
        <MenuItem
          icon={<DownloadSimple size={16} />}
          onClick={() => {
            const url = URL.createObjectURL(new Blob([withTitle()], { type: "text/markdown;charset=utf-8" }));
            const a = document.createElement("a");
            a.href = url;
            a.download = fileName(title);
            a.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
        >
          Download .md
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<ClockCounterClockwise size={16} />} onClick={onHistory}>
          Version history
        </MenuItem>
        {canEdit ? (
          <>
            <MenuSeparator />
            <MenuItem danger icon={<Trash size={16} />} onClick={() => setConfirmTrash(true)}>
              Move to trash
            </MenuItem>
          </>
        ) : null}
      </Menu>
      <Dialog
        open={confirmTrash}
        onOpenChange={setConfirmTrash}
        title="Move this page to the trash?"
        description="Its subpages move with it. You can restore them from the trash."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmTrash(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={trashing}
              onClick={async () => {
                setTrashing(true);
                try {
                  await onTrash();
                  setConfirmTrash(false);
                } finally {
                  setTrashing(false);
                }
              }}
            >
              Move to trash
            </Button>
          </>
        }
      />
    </>
  );
}
