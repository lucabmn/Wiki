import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { ContextMenu } from "@octavo/ui/context-menu";
import { cx } from "@octavo/ui/cx";
import { IconButton } from "@octavo/ui/icon-button";
import { Menu, MenuItem, MenuSeparator } from "@octavo/ui/menu";
import { toast } from "@octavo/ui/toast";
import {
  ArrowSquareOut,
  CopySimple,
  DotsThree,
  FileText,
  LinkSimple,
  LockSimple,
  PencilSimple,
  Plus,
  Star,
  Trash,
  UploadSimple,
} from "@phosphor-icons/react";
import {
  closestCenter,
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  DragOverlay,
  type KeyboardCoordinateGetter,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useMemo, useRef, useState } from "react";
import { PublishNoteDialog } from "#/features/notes/publish-note-dialog.tsx";
import { useDuplicatePage } from "#/features/templates/page-copies.tsx";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { copyPageLink, pageUrl, treeInput, useFavoriteIds, usePageActions } from "./page-actions.ts";
import {
  ancestorIds,
  applyMove,
  buildTree,
  type Drop,
  type DropPlacement,
  isInvalidDrop,
  moveInput,
  type TreeNode,
  type TreePage,
  visibleRows,
} from "./page-tree.ts";
import { Caret, rowActionClass } from "./tree-parts.tsx";
import { useDisclosure } from "./tree-state.tsx";

type Space = AppOutputs["space"]["list"][number];
type Actions = ReturnType<typeof usePageActions>;

const INDENT = 14;
const KEY_STEP = 10;

// Keyboard dragging moves in steps a third of a row tall, so every drop zone (before/inside/after) is reachable.
const keyboardCoordinates: KeyboardCoordinateGetter = (event, { currentCoordinates }) => {
  if (event.code === "ArrowDown") {
    event.preventDefault();
    return { ...currentCoordinates, y: currentCoordinates.y + KEY_STEP };
  }
  if (event.code === "ArrowUp") {
    event.preventDefault();
    return { ...currentCoordinates, y: currentCoordinates.y - KEY_STEP };
  }
  return undefined;
};

const collision: CollisionDetection = (args) =>
  args.pointerCoordinates ? pointerWithin(args) : closestCenter(args);

function dragY(event: DragMoveEvent): number | null {
  const start = event.activatorEvent;
  if (start instanceof PointerEvent || start instanceof MouseEvent) return start.clientY + event.delta.y;
  const rect = event.active.rect.current.translated;
  return rect ? rect.top + rect.height / 2 : null;
}

// Rows use content-visibility (paint containment), so indicators must stay inside the row box.
function DropIndicator({ placement, depth }: { placement: DropPlacement; depth: number }) {
  if (placement === "inside") {
    return (
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-md bg-mark-soft inset-ring inset-ring-mark"
      />
    );
  }
  const indent = 4 + (placement === "first-child" ? depth + 1 : depth) * INDENT + 20;
  return (
    <span
      aria-hidden
      className={cx(
        "pointer-events-none absolute right-1 h-0.5 rounded-pill bg-mark",
        placement === "before" ? "top-0" : "bottom-0",
      )}
      style={{ left: indent }}
    />
  );
}

function RowMenuItems({
  node,
  canEdit,
  isFavorite,
  actions,
  onDuplicate,
  onRename,
  onPublish,
}: {
  node: TreeNode;
  canEdit: boolean;
  isFavorite: boolean;
  actions: Actions;
  onDuplicate: (page: TreeNode) => void;
  onRename: () => void;
  /** Private notes only: move the note into a shared space. */
  onPublish?: () => void;
}) {
  return (
    <>
      <MenuItem
        icon={<ArrowSquareOut size={16} />}
        onClick={() => window.open(pageUrl(node.id), "_blank", "noopener")}
      >
        {m.shell_page_open_new_tab()}
      </MenuItem>
      <MenuItem icon={<LinkSimple size={16} />} onClick={() => void copyPageLink(node.id)}>
        {m.shell_page_copy_link()}
      </MenuItem>
      <MenuItem
        icon={<Star size={16} weight={isFavorite ? "fill" : "regular"} />}
        onClick={() => actions.favorite.mutate({ id: node.id, on: !isFavorite })}
      >
        {isFavorite ? m.shell_page_favorite_remove() : m.shell_page_favorite_add()}
      </MenuItem>
      {canEdit ? (
        <>
          <MenuSeparator />
          <MenuItem icon={<Plus size={16} />} onClick={() => actions.createChild.mutate(node.id)}>
            {m.shell_page_new_inside()}
          </MenuItem>
          <MenuItem icon={<PencilSimple size={16} />} onClick={onRename}>
            {m.shell_page_rename()}
          </MenuItem>
          <MenuItem icon={<CopySimple size={16} />} onClick={() => onDuplicate(node)}>
            {m.templates_menu_duplicate()}
          </MenuItem>
          {onPublish ? (
            <MenuItem icon={<UploadSimple size={16} />} onClick={onPublish}>
              {m.shell_page_publish()}
            </MenuItem>
          ) : null}
          <MenuSeparator />
          <MenuItem
            danger
            icon={<Trash size={16} />}
            onClick={() => actions.trash.mutate({ id: node.id, title: node.title })}
          >
            {m.shell_page_trash()}
          </MenuItem>
        </>
      ) : null}
    </>
  );
}

function RenameInput({ title, onDone }: { title: string; onDone: (title: string | null) => void }) {
  const done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  return (
    <input
      autoFocus
      aria-label={m.shell_page_title_aria()}
      defaultValue={title}
      maxLength={200}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(e.currentTarget.value);
        if (e.key === "Escape") finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
      className="h-6 min-w-0 flex-1 rounded-xs border border-line-strong bg-raised px-1.5 text-[13px] text-fg outline-none"
    />
  );
}

function PageRow({
  node,
  depth,
  open,
  onToggle,
  active,
  canEdit,
  isFavorite,
  actions,
  onDuplicate,
  drop,
  dragging,
  personal,
}: {
  node: TreeNode;
  depth: number;
  personal: boolean;
  open: boolean;
  onToggle: () => void;
  active: boolean;
  canEdit: boolean;
  isFavorite: boolean;
  actions: Actions;
  onDuplicate: (page: TreeNode) => void;
  drop: DropPlacement | null;
  dragging: boolean;
}) {
  const [renaming, setRenaming] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const { setNodeRef: setDropRef } = useDroppable({ id: node.id, disabled: !canEdit });
  const {
    setNodeRef: setDragRef,
    listeners,
    attributes,
  } = useDraggable({ id: node.id, disabled: !canEdit || renaming });
  const title = node.title || m.common_untitled();

  const menuItems = (
    <RowMenuItems
      node={node}
      canEdit={canEdit}
      isFavorite={isFavorite}
      actions={actions}
      onDuplicate={onDuplicate}
      onRename={() => setRenaming(true)}
      onPublish={personal && canEdit ? () => setPublishing(true) : undefined}
    />
  );

  const row = (
    <div
      ref={setDropRef}
      className={cx(
        "group/row relative flex h-[30px] items-center rounded-md pr-1 text-[13px]",
        active ? "bg-active text-fg" : "text-muted hover:bg-hover hover:text-fg",
        dragging && "opacity-40",
      )}
      style={{ paddingLeft: 4 + depth * INDENT }}
    >
      {Array.from({ length: depth }, (_, i) => (
        <span
          key={i}
          aria-hidden
          className="pointer-events-none absolute inset-y-0 w-px bg-line"
          style={{ left: 4 + i * INDENT + 9.5 }}
        />
      ))}
      {active ? (
        <span aria-hidden className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-sm bg-mark" />
      ) : null}
      {node.children.length ? (
        <Caret open={open} onToggle={onToggle} label={title} />
      ) : (
        <span className="inline-flex size-5 shrink-0 items-center justify-center text-subtle">
          {node.icon ? <span className="text-xs">{node.icon}</span> : <FileText size={13} />}
        </span>
      )}
      {renaming ? (
        <RenameInput
          title={node.title}
          onDone={(value) => {
            setRenaming(false);
            const next = value?.trim();
            if (next !== undefined && next !== node.title)
              actions.rename.mutate({ id: node.id, title: next });
          }}
        />
      ) : (
        <Link
          ref={setDragRef}
          to="/pages/$pageId"
          params={{ pageId: node.id }}
          draggable={false}
          aria-current={active ? "page" : undefined}
          {...attributes}
          {...listeners}
          // dnd-kit makes the activator a button for screen readers; this is a link that can also be moved.
          role="link"
          aria-roledescription={canEdit ? m.shell_page_movable_aria() : undefined}
          className={cx(
            "flex h-full min-w-0 flex-1 items-center rounded-sm pl-1 outline-offset-0",
            active && "font-medium",
            "group-focus-within/row:pr-12 group-hover/row:pr-12 [@media(hover:none)]:pr-12",
          )}
        >
          <span className="truncate">{title}</span>
          {node.restricted ? (
            <LockSimple
              size={11}
              weight="bold"
              aria-label={m.shell_page_restricted_aria()}
              className="ml-1.5 shrink-0 text-subtle"
            />
          ) : null}
          {node.status === "draft" ? (
            <span className="ml-1.5 shrink-0 text-[11px] text-subtle">{m.shell_page_draft()}</span>
          ) : null}
        </Link>
      )}
      {renaming ? null : (
        <span className="absolute right-1 flex items-center">
          {canEdit ? (
            <IconButton
              label={m.shell_page_new_inside_named({ title })}
              size="sm"
              className={cx("size-6", rowActionClass)}
              onClick={() => actions.createChild.mutate(node.id)}
            >
              <Plus size={14} />
            </IconButton>
          ) : null}
          <Menu
            align="start"
            trigger={
              <IconButton
                label={m.shell_options_named({ name: title })}
                size="sm"
                className={cx("size-6", rowActionClass)}
              >
                <DotsThree size={16} weight="bold" />
              </IconButton>
            }
          >
            {menuItems}
          </Menu>
        </span>
      )}
      {drop ? <DropIndicator placement={drop} depth={depth} /> : null}
    </div>
  );

  return (
    <li className="[contain-intrinsic-size:auto_30px] [content-visibility:auto]">
      <ContextMenu trigger={row}>{menuItems}</ContextMenu>
      {publishing ? <PublishNoteDialog note={node} open onOpenChange={setPublishing} /> : null}
    </li>
  );
}

function TreeMessage({ indent, children }: { indent: boolean; children: ReactNode }) {
  return <p className={cx("py-1 text-xs text-subtle", indent ? "pl-9" : "pl-2.5")}>{children}</p>;
}

/** One space's pages in the sidebar: lazy, expandable, drag to reorder and nest. */
export function PageTree({
  space,
  activePageId,
  indent = true,
}: {
  space: Pick<Space, "id" | "kind" | "canEdit">;
  activePageId: string | undefined;
  /** Indent under a space row; the private area's tree starts flush. */
  indent?: boolean;
}) {
  const queryClient = useQueryClient();
  const personal = space.kind === "personal";
  const input = treeInput(space.id, personal);
  const { data: pages, isPending, isError, refetch } = useQuery(orpc.page.tree.queryOptions({ input }));
  const actions = usePageActions(space.id, { personal });
  const duplicate = useDuplicatePage();
  const favorites = useFavoriteIds();
  const { canEdit } = space;

  const activePath = useMemo(
    () => new Set(pages && activePageId ? ancestorIds(pages, activePageId) : []),
    [pages, activePageId],
  );
  const { isOpen, toggle, open } = useDisclosure(activePath);
  const rows = useMemo(() => visibleRows(buildTree(pages ?? []), isOpen), [pages, isOpen]);
  const titleOf = (id: string | number) => pages?.find((p) => p.id === id)?.title || m.common_untitled();

  // A stable id keeps dnd-kit's aria-describedby identical on the server and the client.
  const dndId = useId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: keyboardCoordinates,
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    }),
  );

  const move = useMutation({
    mutationFn: ({ id, target }: { id: string; target: Drop }) => {
      const input = moveInput(pages ?? [], target);
      if (!input) throw new Error(m.shell_tree_error_place_gone());
      return client.page.move({ id, ...input });
    },
    onMutate: ({ id, target }) => ({
      previous: actions.setTree((list: TreePage[]) => applyMove(list, id, target)),
    }),
    onError: (error, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(orpc.page.tree.queryKey({ input }), context.previous);
      }
      toast.add({ title: m.shell_page_toast_not_moved(), description: errorMessage(error), type: "error" });
    },
    onSettled: () => actions.refresh(),
  });

  function computeDrop(event: DragMoveEvent): Drop | null {
    const { over, active } = event;
    if (!over || !pages || over.id === active.id) return null;
    const y = dragY(event);
    if (y === null) return null;
    const rel = (y - over.rect.top) / over.rect.height;
    const targetId = String(over.id);
    const target = rows.find((r) => r.node.id === targetId)?.node;
    let placement: DropPlacement = rel < 0.3 ? "before" : rel > 0.7 ? "after" : "inside";
    if (placement === "after" && target?.children.length && isOpen(targetId)) placement = "first-child";
    const next = { targetId, placement };
    return isInvalidDrop(pages, String(active.id), next) ? null : next;
  }

  function onDragEnd(event: DragEndEvent) {
    const target = computeDrop(event);
    setActiveId(null);
    setDrop(null);
    if (!target) return;
    if (target.placement === "inside" || target.placement === "first-child") open(target.targetId);
    move.mutate({ id: String(event.active.id), target });
  }

  if (isPending) return <TreeMessage indent={indent}>{m.shell_tree_loading()}</TreeMessage>;
  if (isError) {
    return (
      <TreeMessage indent={indent}>
        <ParaglideMessage
          message={m.shell_tree_load_failed}
          markup={{
            retry: ({ children }) => (
              <button type="button" className="underline hover:text-fg" onClick={() => void refetch()}>
                {children}
              </button>
            ),
          }}
        />
      </TreeMessage>
    );
  }
  if (!rows.length)
    return (
      <TreeMessage indent={indent}>
        {personal ? m.shell_tree_empty_notes() : m.shell_tree_empty_pages()}
      </TreeMessage>
    );

  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      collisionDetection={collision}
      onDragStart={(event) => setActiveId(String(event.active.id))}
      onDragMove={(event) => setDrop(computeDrop(event))}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setActiveId(null);
        setDrop(null);
      }}
      accessibility={{
        screenReaderInstructions: {
          draggable: m.shell_dnd_instructions(),
        },
        announcements: {
          onDragStart: ({ active }) => m.shell_dnd_picked_up({ title: titleOf(active.id) }),
          onDragOver: ({ active, over }) =>
            over && drop
              ? m.shell_dnd_over({
                  title: titleOf(active.id),
                  target: titleOf(over.id),
                  placement: drop.placement,
                })
              : undefined,
          onDragEnd: ({ active, over }) =>
            over && drop
              ? m.shell_dnd_moved({
                  title: titleOf(active.id),
                  target: titleOf(over.id),
                  placement: drop.placement,
                })
              : m.shell_dnd_not_moved({ title: titleOf(active.id) }),
          onDragCancel: ({ active }) => m.shell_dnd_cancelled({ title: titleOf(active.id) }),
        },
      }}
    >
      <ul className={cx("relative", indent && "pl-[18px]")}>
        {rows.map(({ node, depth }) => (
          <PageRow
            key={node.id}
            node={node}
            depth={depth}
            open={isOpen(node.id)}
            onToggle={() => toggle(node.id)}
            active={node.id === activePageId}
            canEdit={canEdit}
            isFavorite={favorites.has(node.id)}
            actions={actions}
            onDuplicate={(page) => void duplicate.start(page, { id: space.id, personal })}
            drop={drop?.targetId === node.id ? drop.placement : null}
            dragging={activeId === node.id}
            personal={personal}
          />
        ))}
      </ul>
      {duplicate.dialog}
      <DragOverlay dropAnimation={null}>
        {activeId ? (
          <div className="flex h-[30px] max-w-56 items-center gap-1.5 rounded-md border border-line bg-raised px-2 text-[13px] text-fg shadow-pop">
            <FileText size={13} className="shrink-0 text-subtle" />
            <span className="truncate">{titleOf(activeId)}</span>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
