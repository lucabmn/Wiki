import { m } from "@octavo/i18n/messages";
import type { AppOutputs } from "@octavo/api";
import { cx } from "@octavo/ui/cx";
import { IconButton } from "@octavo/ui/icon-button";
import { Menu, MenuItem, MenuSeparator } from "@octavo/ui/menu";
import { SpaceTile } from "@octavo/ui/space-tile";
import { DotsThree, GearSix, LockSimple, Plus, UsersThree } from "@phosphor-icons/react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, useParams, useRouterState } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { SpaceAccessDialog } from "#/features/access/space-access-dialog.tsx";
import { SpaceDialog } from "#/features/space/space-dialog.tsx";
import { orpc } from "#/lib/orpc.ts";
import { usePageActions } from "./page-actions.ts";
import { PageTree } from "./page-tree-view.tsx";
import { TreeStateProvider, useDisclosure } from "./tree-state.tsx";
import { Caret, rowActionClass } from "./tree-parts.tsx";

type Space = AppOutputs["space"]["list"][number];

function useActiveSpaceId(): string | undefined {
  // The page and space routes expose the current space through their loader data.
  return useRouterState({
    select: (s) => {
      for (const match of [...s.matches].reverse()) {
        const data = match.loaderData as { spaceId?: string } | undefined;
        if (data?.spaceId) return data.spaceId;
      }
      return undefined;
    },
  });
}

function SpaceSection({
  space,
  active,
  activePageId,
}: {
  space: Space;
  active: boolean;
  activePageId: string | undefined;
}) {
  const defaults = useMemo(() => new Set(active ? [space.id] : []), [active, space.id]);
  const { isOpen, toggle } = useDisclosure(defaults);
  const { createChild } = usePageActions(space.id);
  const [editing, setEditing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const open = isOpen(space.id);
  const { canEdit, canManage } = space;

  return (
    <li>
      <div className="group/row relative flex h-8 items-center gap-1 rounded-md pr-1 hover:bg-hover">
        <Caret open={open} label={space.name} onToggle={() => toggle(space.id)} />
        <Link
          to="/spaces/$spaceSlug"
          params={{ spaceSlug: space.slug }}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-sm text-muted group-hover/row:text-fg data-[status=active]:font-medium data-[status=active]:text-fg"
        >
          <SpaceTile color={space.color} icon={space.icon} size={18} />
          <span className="truncate">{space.name}</span>
          {space.defaultAccess === "none" ? (
            <LockSimple
              size={12}
              aria-label={m.shell_space_invited_only_aria()}
              className="shrink-0 text-subtle"
            />
          ) : null}
        </Link>
        {canEdit ? (
          <IconButton
            label={m.shell_space_new_page_in({ space: space.name })}
            size="sm"
            className={cx("size-6", rowActionClass)}
            disabled={createChild.isPending}
            onClick={() => createChild.mutate(null)}
          >
            <Plus size={14} />
          </IconButton>
        ) : null}
        {canManage ? (
          <Menu
            align="start"
            trigger={
              <IconButton
                label={m.shell_options_named({ name: space.name })}
                size="sm"
                className={cx("size-6", rowActionClass)}
              >
                <DotsThree size={16} weight="bold" />
              </IconButton>
            }
          >
            <MenuItem icon={<Plus size={16} />} onClick={() => createChild.mutate(null)}>
              {m.shell_space_new_page()}
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon={<UsersThree size={16} />} onClick={() => setSharing(true)}>
              {m.shell_space_access()}
            </MenuItem>
            <MenuItem icon={<GearSix size={16} />} onClick={() => setEditing(true)}>
              {m.shell_space_settings()}
            </MenuItem>
          </Menu>
        ) : null}
      </div>
      {open ? <PageTree space={space} activePageId={activePageId} /> : null}
      {editing ? <SpaceDialog space={space} open onOpenChange={setEditing} /> : null}
      {sharing ? <SpaceAccessDialog space={space} open onOpenChange={setSharing} /> : null}
    </li>
  );
}

/** The "Spaces" group: coloured tiles, each expandable into its page tree. */
export function SpaceList() {
  const { data: all } = useSuspenseQuery(orpc.space.list.queryOptions());
  const spaces = all.filter((space) => space.kind === "standard");
  const params = useParams({ strict: false });
  const activePageId = "pageId" in params ? params.pageId : undefined;
  const activeSpaceId = useActiveSpaceId();

  if (!spaces.length) {
    return <p className="px-2 py-1 text-xs text-subtle">{m.shell_spaces_empty()}</p>;
  }
  return (
    <TreeStateProvider>
      <ul className="flex flex-col gap-px">
        {spaces.map((space) => (
          <SpaceSection
            key={space.id}
            space={space}
            active={space.id === activeSpaceId}
            activePageId={activePageId}
          />
        ))}
      </ul>
    </TreeStateProvider>
  );
}
