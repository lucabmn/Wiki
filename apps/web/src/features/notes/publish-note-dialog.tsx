import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { Field } from "@octavo/ui/field";
import { Select } from "@octavo/ui/select";
import { toast } from "@octavo/ui/toast";
import { Tooltip } from "@octavo/ui/tooltip";
import { UploadSimple } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { errorMessage } from "#/components/shell/network-status.tsx";
import { buildTree, type TreeNode } from "#/components/shell/page-tree.ts";
import { client, orpc } from "#/lib/orpc.ts";

const TOP = "top";

/** Pages of a space as select options, indented by depth. */
function parentOptions(nodes: TreeNode[], depth = 0): { value: string; label: string }[] {
  return nodes.flatMap((node) => [
    { value: node.id, label: `${" ".repeat(depth)}${node.title || "Untitled"}` },
    ...parentOptions(node.children, depth + 1),
  ]);
}

export type PublishNoteDialogProps = {
  note: { id: string; title: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** Moves a private note (and its sub-pages) into a shared space. Never the other way round. */
export function PublishNoteDialog({ note, open, onOpenChange }: PublishNoteDialogProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const spaces = useQuery({ ...orpc.space.list.queryOptions(), enabled: open });
  const targets = useMemo(
    () => (spaces.data ?? []).filter((s) => s.kind === "standard" && s.role !== "viewer" && !s.archivedAt),
    [spaces.data],
  );
  const [chosenSpace, setSpaceId] = useState<string | null>(null);
  const spaceId = chosenSpace ?? targets[0]?.id ?? "";
  const [parentId, setParentId] = useState(TOP);
  const tree = useQuery({
    ...orpc.page.tree.queryOptions({ input: { spaceId } }),
    enabled: open && Boolean(spaceId),
  });
  const parents = useMemo(() => parentOptions(buildTree(tree.data ?? [])), [tree.data]);

  const publish = useMutation({
    mutationFn: () =>
      client.notes.publish({ id: note.id, spaceId, parentId: parentId === TOP ? null : parentId }),
    onSuccess: async () => {
      onOpenChange(false);
      toast.add({ title: "Published" });
      await queryClient.invalidateQueries();
      await navigate({ to: "/pages/$pageId", params: { pageId: note.id } });
    },
    onError: (error) =>
      toast.add({ title: "Not published", description: errorMessage(error), type: "error" }),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Publish “${note.title || "Untitled"}”`}
      description="Its version history and comments are deleted."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="mark" disabled={!spaceId || publish.isPending} onClick={() => publish.mutate()}>
            Publish
          </Button>
        </>
      }
    >
      {spaces.data && !targets.length ? (
        <p className="text-sm text-muted">There is no space you can write in.</p>
      ) : (
        <div className="flex flex-col gap-4">
          <Field label="Space">
            <Select
              aria-label="Space"
              value={spaceId}
              disabled={!targets.length}
              onValueChange={(id) => {
                setSpaceId(id);
                setParentId(TOP);
              }}
              options={targets.map((s) => ({ value: s.id, label: s.name }))}
            />
          </Field>
          <Field label="Inside">
            <Select
              aria-label="Inside"
              value={parentId}
              disabled={!spaceId}
              onValueChange={setParentId}
              options={[{ value: TOP, label: "Top level" }, ...parents]}
            />
          </Field>
        </div>
      )}
    </Dialog>
  );
}

/**
 * Top-bar button for the page screen: opens the publish dialog for a private page the viewer can edit,
 * renders nothing otherwise. Mount with `<PublishNoteButton pageId={id} />`.
 */
export function PublishNoteButton({ pageId }: { pageId: string }) {
  const { data: page } = useQuery(orpc.page.get.queryOptions({ input: { id: pageId } }));
  const [open, setOpen] = useState(false);
  if (!page?.isPrivate || !page.canEdit) return null;
  return (
    <>
      <Tooltip content="Publish to a shared space">
        <Button size="sm" onClick={() => setOpen(true)}>
          <UploadSimple size={14} />
          Publish
        </Button>
      </Tooltip>
      {open ? <PublishNoteDialog note={page} open onOpenChange={setOpen} /> : null}
    </>
  );
}
