import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@octavo/ui/menu";
import { SpaceTile } from "@octavo/ui/space-tile";
import { toast } from "@octavo/ui/toast";
import { CaretDown, FileArrowUp, Layout, Plus } from "@phosphor-icons/react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ImportDialog } from "#/features/import/import-dialog.tsx";
import { NewFromTemplateDialog } from "#/features/templates/new-from-template-lazy.tsx";
import { NewPageButton } from "#/features/templates/new-page-button.tsx";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";

/** "New page" outside a space: asks where it belongs, or starts right away when there is only one place. */
export function NewPageMenu() {
  const { data } = useSuspenseQuery(orpc.space.list.queryOptions());
  const spaces = data.filter((s) => s.kind === "standard" && s.canEdit);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [picking, setPicking] = useState(false);
  const [importing, setImporting] = useState(false);
  const create = useMutation({
    mutationFn: (spaceId: string) => client.page.create({ spaceId, title: "" }),
    onSuccess: async (page) => {
      void queryClient.invalidateQueries({ queryKey: orpc.page.tree.key() });
      void queryClient.invalidateQueries({ queryKey: orpc.space.key() });
      await navigate({ to: "/pages/$pageId", params: { pageId: page.id }, search: { edit: 1 } });
    },
    onError: (error) =>
      toast.add({ title: m.shell_page_toast_not_created(), description: errorMessage(error), type: "error" }),
  });
  const [only, ...others] = spaces;
  if (!only) return null;
  if (!others.length) {
    return (
      <NewPageButton spaceId={only.id} disabled={create.isPending} onCreate={() => create.mutate(only.id)} />
    );
  }
  return (
    <>
      <Menu
        align="end"
        className="max-h-80 overflow-y-auto"
        trigger={
          <Button variant="primary" disabled={create.isPending}>
            <Plus size={16} />
            {m.shell_space_new_page()}
            <CaretDown size={12} weight="bold" aria-hidden />
          </Button>
        }
      >
        <MenuLabel>{m.nav_space()}</MenuLabel>
        {spaces.map((space) => (
          <MenuItem
            key={space.id}
            icon={<SpaceTile color={space.color} icon={space.icon} size={18} />}
            onClick={() => create.mutate(space.id)}
          >
            <span className="max-w-56 truncate">{space.name}</span>
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem icon={<Layout size={16} />} onClick={() => setPicking(true)}>
          {m.templates_from_template()}
        </MenuItem>
        <MenuItem icon={<FileArrowUp size={16} />} onClick={() => setImporting(true)}>
          {m.import_title()}
        </MenuItem>
      </Menu>
      <ImportDialog open={importing} onOpenChange={setImporting} />
      {picking ? <NewFromTemplateDialog onClose={() => setPicking(false)} /> : null}
    </>
  );
}
