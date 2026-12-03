import { Badge } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { EmptyState } from "@octavo/ui/empty-state";
import { SpaceTile } from "@octavo/ui/space-tile";
import { FileText, GearSix, LockSimple, Plus } from "@phosphor-icons/react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { usePageActions } from "#/components/shell/page-actions.ts";
import { buildTree, type TreeNode } from "#/components/shell/page-tree.ts";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { orpc } from "#/lib/orpc.ts";
import { SpaceDialog } from "./space-dialog.tsx";

const ROLE_LABEL = {
  viewer: "You can view",
  editor: "You can edit",
  manager: "You manage this space",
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
            <span className="min-w-0 flex-1 truncate text-fg">{node.title || "Untitled"}</span>
            {node.status === "draft" ? <Badge>Draft</Badge> : null}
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
  const tree = buildTree(pages);
  const canEdit = space.role !== "viewer";

  const newPage = canEdit ? (
    <Button variant="primary" disabled={createChild.isPending} onClick={() => createChild.mutate(null)}>
      <Plus size={16} />
      New page
    </Button>
  ) : null;

  return (
    <>
      <TopBar
        crumbs={[
          { label: "Spaces", link: { to: "/spaces" } },
          { label: space.name, leading: <SpaceTile color={space.color} icon={space.icon} size={18} /> },
        ]}
        actions={
          space.role === "manager" ? (
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
              <GearSix size={16} />
              Space settings
            </Button>
          ) : null
        }
      />
      <div className="mx-auto w-full max-w-3xl px-5 pt-12 pb-20 md:px-10 md:pt-16">
        <header className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <SpaceTile color={space.color} icon={space.icon} size={44} />
            <h1 className="font-display mt-5 text-3xl text-fg md:text-4xl">{space.name}</h1>
            {space.description ? (
              <p className="mt-3 max-w-prose text-md text-muted">{space.description}</p>
            ) : null}
            <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-subtle">
              {space.visibility === "private" ? (
                <span className="inline-flex items-center gap-1">
                  <LockSimple size={13} /> Private
                </span>
              ) : null}
              <span>
                {space.pageCount} {space.pageCount === 1 ? "page" : "pages"}
              </span>
              <span>{ROLE_LABEL[space.role]}</span>
            </p>
          </div>
          {tree.length ? <div className="shrink-0">{newPage}</div> : null}
        </header>

        <section aria-labelledby="space-pages" className="mt-10">
          <h2 id="space-pages" className="sr-only">
            Pages
          </h2>
          {tree.length ? (
            <div className="-mx-2">
              <Rows nodes={tree} depth={0} />
            </div>
          ) : (
            <EmptyState className="py-10" title="Nothing written here yet." action={newPage} />
          )}
        </section>
      </div>
      {editing ? <SpaceDialog space={space} open onOpenChange={setEditing} /> : null}
    </>
  );
}
