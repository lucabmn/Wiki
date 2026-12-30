import { m } from "@octavo/i18n/messages";
import { Badge } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { EmptyState } from "@octavo/ui/empty-state";
import { IconButton } from "@octavo/ui/icon-button";
import { Menu, MenuItem, MenuSeparator } from "@octavo/ui/menu";
import { SpaceTile } from "@octavo/ui/space-tile";
import {
  DotsThree,
  DownloadSimple,
  FileText,
  FileZip,
  GearSix,
  LockSimple,
  UsersThree,
} from "@phosphor-icons/react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { usePageActions } from "#/components/shell/page-actions.ts";
import { buildTree, type TreeNode } from "#/components/shell/page-tree.ts";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { SpaceAccessDialog } from "#/features/access/space-access-dialog.tsx";
import { downloadSpace } from "#/features/export/download.ts";
import { ImportDialog } from "#/features/import/import-dialog.tsx";
import { NewPageButton } from "#/features/templates/new-page-button.tsx";
import { orpc } from "#/lib/orpc.ts";
import { SpaceDialog } from "./space-dialog.tsx";

const ACCESS_LABEL = {
  read: m.space_access_yours_read,
  comment: m.space_access_yours_comment,
  edit: m.space_access_yours_edit,
  manage: m.space_access_yours_manage,
} as const;

function Rows({ nodes, depth }: { nodes: TreeNode[]; depth: number }) {
  return (
    <ul className={depth ? "ml-[17px] border-l border-line pl-2" : undefined}>
      {nodes.map((node) => (
        <li key={node.id} className="[contain-intrinsic-size:auto_40px] [content-visibility:auto]">
          <Link
            to="/pages/$pageId"
            params={{ pageId: node.id }}
            className="group flex min-h-10 items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors duration-(--dur-fast) hover:bg-hover"
          >
            {node.icon ? (
              <span className="w-4 shrink-0 text-center text-sm">{node.icon}</span>
            ) : (
              <FileText size={16} className="shrink-0 text-subtle group-hover:text-muted" />
            )}
            <span className="min-w-0 truncate text-fg">{node.title || m.common_untitled()}</span>
            {node.restricted ? (
              <LockSimple
                size={13}
                weight="bold"
                aria-label={m.space_page_restricted_aria()}
                className="shrink-0 text-subtle"
              />
            ) : null}
            <span className="flex-1" />
            {node.status === "draft" ? <Badge>{m.space_page_draft()}</Badge> : null}
            <TimeAgo date={node.updatedAt} className="shrink-0 text-xs text-subtle" />
          </Link>
          {node.children.length ? <Rows nodes={node.children} depth={depth + 1} /> : null}
        </li>
      ))}
    </ul>
  );
}

export function SpaceScreen({ slug }: { slug: string }) {
  const { data: space } = useSuspenseQuery(orpc.space.get.queryOptions({ input: { idOrSlug: slug } }));
  const { data: pages } = useSuspenseQuery(orpc.page.tree.queryOptions({ input: { spaceId: space.id } }));
  const { createChild } = usePageActions(space.id);
  const [editing, setEditing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [importing, setImporting] = useState(false);
  const tree = buildTree(pages);

  const newPage = (
    <NewPageButton
      spaceId={space.id}
      disabled={createChild.isPending}
      onCreate={() => createChild.mutate(null)}
    />
  );

  return (
    <>
      <TopBar
        crumbs={[
          { label: m.nav_spaces(), link: { to: "/spaces" } },
          { label: space.name, leading: <SpaceTile color={space.color} icon={space.icon} size={18} /> },
        ]}
        actions={
          space.canEdit || space.canManage ? (
            <>
              {space.canManage ? (
                <Button variant="ghost" size="sm" onClick={() => setSharing(true)}>
                  <UsersThree size={16} />
                  {m.space_access()}
                </Button>
              ) : null}
              <Menu
                align="end"
                trigger={
                  <IconButton label={m.space_menu_aria()}>
                    <DotsThree size={18} weight="bold" />
                  </IconButton>
                }
              >
                {space.canEdit ? (
                  <MenuItem icon={<DownloadSimple size={16} />} onClick={() => setImporting(true)}>
                    {m.import_open()}
                  </MenuItem>
                ) : null}
                {space.canManage ? (
                  <>
                    <MenuItem icon={<FileZip size={16} />} onClick={() => void downloadSpace(space.id)}>
                      {m.export_space_zip()}
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem icon={<GearSix size={16} />} onClick={() => setEditing(true)}>
                      {m.space_settings()}
                    </MenuItem>
                  </>
                ) : null}
              </Menu>
            </>
          ) : null
        }
      />
      <div className="mx-auto w-full max-w-3xl px-5 pt-6 pb-24 md:px-10 md:pt-10">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <SpaceTile color={space.color} icon={space.icon} size={36} />
              <h1 className="font-display min-w-0 text-3xl text-fg">{space.name}</h1>
            </div>
            {space.description ? (
              <p className="mt-3 max-w-prose text-md text-muted">{space.description}</p>
            ) : null}
            <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-subtle">
              {space.defaultAccess === "none" ? (
                <span className="inline-flex items-center gap-1">
                  <LockSimple size={13} /> {m.space_invited_only()}
                </span>
              ) : null}
              <span>{m.space_pages_count({ count: space.pageCount })}</span>
              <span>{ACCESS_LABEL[space.access]()}</span>
            </p>
          </div>
          {tree.length && space.canEdit ? <div className="shrink-0">{newPage}</div> : null}
        </header>

        <section aria-labelledby="space-pages" className="mt-10">
          <h2 id="space-pages" className="sr-only">
            {m.space_pages_heading()}
          </h2>
          {tree.length ? (
            <div className="-mx-2">
              <Rows nodes={tree} depth={0} />
            </div>
          ) : (
            <EmptyState
              className="py-10"
              title={m.space_empty()}
              action={
                space.canEdit ? (
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button onClick={() => setImporting(true)}>
                      <DownloadSimple size={16} />
                      {m.import_open()}
                    </Button>
                    {newPage}
                  </div>
                ) : undefined
              }
            />
          )}
        </section>
      </div>
      {editing ? <SpaceDialog space={space} open onOpenChange={setEditing} /> : null}
      <ImportDialog open={importing} onOpenChange={setImporting} spaceId={space.id} />
      {sharing ? <SpaceAccessDialog space={space} open onOpenChange={setSharing} /> : null}
    </>
  );
}
