import { Badge } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { EmptyState } from "@octavo/ui/empty-state";
import { IconButton } from "@octavo/ui/icon-button";
import { Kbd } from "@octavo/ui/kbd";
import { Tooltip } from "@octavo/ui/tooltip";
import { Brain, CaretRight, FileText, Plus, UploadSimple } from "@phosphor-icons/react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { treeInput } from "#/components/shell/page-actions.ts";
import { buildTree, type TreeNode } from "#/components/shell/page-tree.ts";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { orpc } from "#/lib/orpc.ts";
import { MEMORY_NAME, NOTES_NAME, PrivateMark } from "./marks.tsx";
import { NEW_NOTE_KEYS, personalSpaceQuery, useNewNote } from "./notes-actions.ts";
import { PublishNoteDialog } from "./publish-note-dialog.tsx";

function Rows({
  nodes,
  depth,
  onPublish,
}: {
  nodes: TreeNode[];
  depth: number;
  onPublish: (n: TreeNode) => void;
}) {
  return (
    <ul className={depth ? "ml-[17px] border-l border-line pl-2" : undefined}>
      {nodes.map((node) => (
        <li key={node.id} className="[contain-intrinsic-size:auto_40px] [content-visibility:auto]">
          <div className="group/row flex items-center gap-1">
            <Link
              to="/pages/$pageId"
              params={{ pageId: node.id }}
              className="flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors duration-(--dur-fast) hover:bg-hover"
            >
              {node.icon ? (
                <span className="w-4 shrink-0 text-center text-sm">{node.icon}</span>
              ) : (
                <FileText size={16} className="shrink-0 text-subtle" />
              )}
              <span className="min-w-0 flex-1 truncate text-fg">{node.title || "Untitled"}</span>
              {node.status === "draft" ? <Badge>Draft</Badge> : null}
              <TimeAgo date={node.updatedAt} className="shrink-0 text-xs text-subtle" />
            </Link>
            <Tooltip content="Publish to a shared space">
              <IconButton
                label={`Publish ${node.title || "Untitled"}`}
                className="opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100"
                onClick={() => onPublish(node)}
              >
                <UploadSimple size={16} />
              </IconButton>
            </Tooltip>
          </div>
          {node.children.length ? (
            <Rows nodes={node.children} depth={depth + 1} onPublish={onPublish} />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** The private area: the person's notes and the way into AI memory. */
export function NotesScreen() {
  const { data: space } = useSuspenseQuery(personalSpaceQuery);
  const { data: pages } = useSuspenseQuery(orpc.page.tree.queryOptions({ input: treeInput(space.id, true) }));
  const memories = useQuery(orpc.notes.memories.queryOptions({ input: { limit: 1 } }));
  const newNote = useNewNote();
  const [publishing, setPublishing] = useState<TreeNode | null>(null);
  const tree = buildTree(pages);
  const memoryCount = memories.data?.total;

  const create = (
    <Tooltip content={NEW_NOTE_KEYS}>
      <Button variant="primary" disabled={newNote.isPending} onClick={() => newNote.mutate(null)}>
        <Plus size={16} />
        New note
      </Button>
    </Tooltip>
  );

  return (
    <>
      <TopBar crumbs={[{ label: NOTES_NAME }]} actions={null} />
      <div className="mx-auto w-full max-w-3xl px-5 pt-12 pb-20 md:px-10 md:pt-16">
        <header>
          <div className="flex items-center justify-between gap-4">
            <h1 className="font-display min-w-0 text-3xl text-fg md:text-4xl">{NOTES_NAME}</h1>
            {/* The empty state carries the only "New note" button when there are no notes. */}
            {tree.length ? <div className="shrink-0">{create}</div> : null}
          </div>
          <p className="mt-3">
            <PrivateMark label size={13} />
          </p>
        </header>

        <Link
          to="/memory"
          className="group mt-10 flex items-center gap-3 rounded-lg border border-line px-3 py-3 transition-colors duration-(--dur-fast) hover:border-line-strong hover:bg-hover"
        >
          <span className="inline-flex size-8 items-center justify-center rounded-md bg-[color-mix(in_oklab,var(--space-plum)_16%,transparent)] text-[var(--space-plum)]">
            <Brain size={18} weight="fill" />
          </span>
          <span className="min-w-0 flex-1 text-sm font-medium text-fg">{MEMORY_NAME}</span>
          {memoryCount !== undefined ? (
            <span className="text-xs text-subtle">
              {memoryCount === 1 ? "1 entry" : `${memoryCount} entries`}
            </span>
          ) : null}
          <CaretRight size={14} className="text-subtle group-hover:text-muted" />
        </Link>

        <section aria-labelledby="notes-list" className="mt-8">
          <h2 id="notes-list" className="sr-only">
            Notes
          </h2>
          {tree.length ? (
            <div className="-mx-2">
              <Rows nodes={tree} depth={0} onPublish={setPublishing} />
            </div>
          ) : (
            <EmptyState
              className="py-10"
              title="Write your first note"
              action={
                <Button variant="primary" disabled={newNote.isPending} onClick={() => newNote.mutate(null)}>
                  <Plus size={16} />
                  New note
                  <Kbd className="ml-1 border-transparent bg-transparent text-on-ink opacity-70">
                    {NEW_NOTE_KEYS}
                  </Kbd>
                </Button>
              }
            />
          )}
        </section>
      </div>
      {publishing ? (
        <PublishNoteDialog note={publishing} open onOpenChange={(open) => !open && setPublishing(null)} />
      ) : null}
    </>
  );
}
