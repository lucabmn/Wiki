import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { IconButton } from "@octavo/ui/icon-button";
import { Menu, MenuItem, MenuSeparator } from "@octavo/ui/menu";
import { toast } from "@octavo/ui/toast";
import { Tooltip } from "@octavo/ui/tooltip";
import { ClockCounterClockwise, DotsThree, LinkSimple, Star, Trash } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { ExportMenu, type ExportMenuProps } from "#/features/export/export-menu.tsx";
import { copyText } from "#/lib/clipboard.ts";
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
        toast.add({ title: m.page_favorite_toast_failed(), type: "error" });
      },
    }),
  );
  const label = on ? m.page_favorite_remove() : m.page_favorite_add();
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
  /** More entries, before the version history. */
  extra?: ReactNode;
  /** Offers "Copy link" here; shared pages have it in their share dialog. */
  copyLink: boolean;
  exports: Omit<ExportMenuProps, "onCopy">;
  onHistory: () => void;
  onTrash: () => Promise<void>;
};

/** Overflow menu: export, history and trash. */
export function PageOverflow({ canEdit, extra, copyLink, exports, onHistory, onTrash }: OverflowProps) {
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [trashing, setTrashing] = useState(false);
  return (
    <>
      <Menu
        align="end"
        trigger={
          <IconButton label={m.page_menu_aria()}>
            <DotsThree size={18} weight="bold" />
          </IconButton>
        }
      >
        {copyLink ? (
          <MenuItem
            icon={<LinkSimple size={16} />}
            onClick={() =>
              void copyText(window.location.href.split(/[?#]/)[0] ?? "", m.page_toast_link_copied())
            }
          >
            {m.page_menu_copy_link()}
          </MenuItem>
        ) : null}
        <ExportMenu {...exports} onCopy={(text) => void copyText(text, m.page_toast_markdown_copied())} />
        <MenuSeparator />
        {extra}
        <MenuItem icon={<ClockCounterClockwise size={16} />} onClick={onHistory}>
          {m.page_menu_history()}
        </MenuItem>
        {canEdit ? (
          <>
            <MenuSeparator />
            <MenuItem danger icon={<Trash size={16} />} onClick={() => setConfirmTrash(true)}>
              {m.page_menu_trash()}
            </MenuItem>
          </>
        ) : null}
      </Menu>
      <Dialog
        open={confirmTrash}
        onOpenChange={setConfirmTrash}
        title={m.page_trash_confirm_title()}
        description={m.page_trash_confirm_description()}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmTrash(false)}>
              {m.common_cancel()}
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
              {m.page_menu_trash()}
            </Button>
          </>
        }
      />
    </>
  );
}
