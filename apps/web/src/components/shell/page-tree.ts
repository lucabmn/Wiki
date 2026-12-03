import type { AppOutputs } from "@octavo/api";

export type TreePage = AppOutputs["page"]["tree"][number];
export type TreeNode = TreePage & { children: TreeNode[] };
type Flat = Pick<TreePage, "id" | "parentId">;

/** Nests the flat, position-ordered page list returned by `page.tree`. */
export function buildTree(pages: ReadonlyArray<TreePage>): TreeNode[] {
  const byId = new Map<string, TreeNode>();
  for (const p of pages) byId.set(p.id, { ...p, children: [] });
  const roots: TreeNode[] = [];
  for (const node of byId.values()) {
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  return roots;
}

/** Ids of the page's ancestors, nearest last. */
export function ancestorIds(pages: ReadonlyArray<Flat>, id: string): string[] {
  const parentOf = new Map(pages.map((p) => [p.id, p.parentId]));
  const out: string[] = [];
  for (let current = parentOf.get(id); current; current = parentOf.get(current)) out.unshift(current);
  return out;
}

export type VisibleRow = { node: TreeNode; depth: number };

/** Depth-first rows whose ancestors are all open: what the sidebar actually renders. */
export function visibleRows(roots: ReadonlyArray<TreeNode>, isOpen: (id: string) => boolean): VisibleRow[] {
  const rows: VisibleRow[] = [];
  const walk = (nodes: ReadonlyArray<TreeNode>, depth: number) => {
    for (const node of nodes) {
      rows.push({ node, depth });
      if (node.children.length && isOpen(node.id)) walk(node.children, depth + 1);
    }
  };
  walk(roots, 0);
  return rows;
}

/** The page plus everything below it, in list order. */
export function subtreeIds(pages: ReadonlyArray<Flat>, id: string): Set<string> {
  const ids = new Set([id]);
  // The list is ordered by position, not depth-first: a child may come before its parent, so iterate.
  for (let grew = true; grew;) {
    grew = false;
    for (const p of pages) {
      if (p.parentId && ids.has(p.parentId) && !ids.has(p.id)) {
        ids.add(p.id);
        grew = true;
      }
    }
  }
  return ids;
}

/**
 * Where a dragged page lands, relative to the row it is over:
 * `before`/`after` = sibling of that row, `inside` = last child, `first-child` = first child.
 */
export type DropPlacement = "before" | "after" | "inside" | "first-child";
export type Drop = { targetId: string; placement: DropPlacement };

/** Arguments for `page.move`. */
export function moveInput(pages: ReadonlyArray<Flat>, drop: Drop) {
  const target = pages.find((p) => p.id === drop.targetId);
  if (!target) return null;
  switch (drop.placement) {
    case "before":
      return { parentId: target.parentId, beforeId: target.id };
    case "after":
      return { parentId: target.parentId, afterId: target.id };
    case "inside":
      return { parentId: target.id };
    case "first-child":
      return { parentId: target.id, afterId: null };
  }
}

/** True when the drop would put a page inside itself (or changes nothing). */
export function isInvalidDrop(pages: ReadonlyArray<Flat>, movingId: string, drop: Drop): boolean {
  return subtreeIds(pages, movingId).has(drop.targetId);
}

/**
 * Optimistic version of `page.move` on the flat list. Only the order among siblings matters to
 * `buildTree`, so the moved page is re-parented and inserted next to its new siblings.
 */
export function applyMove<T extends Flat>(pages: ReadonlyArray<T>, movingId: string, drop: Drop): T[] {
  const moving = pages.find((p) => p.id === movingId);
  const rest = pages.filter((p) => p.id !== movingId);
  const target = rest.find((p) => p.id === drop.targetId);
  if (!moving || !target || isInvalidDrop(pages, movingId, drop)) return [...pages];
  const sibling = drop.placement === "before" || drop.placement === "after";
  const moved = { ...moving, parentId: sibling ? target.parentId : target.id };
  const targetIndex = rest.indexOf(target);
  const childIndexes = rest.flatMap((p, i) => (p.parentId === target.id ? [i] : []));
  const insertAt = {
    before: targetIndex,
    after: targetIndex + 1,
    inside: childIndexes.length ? Math.max(...childIndexes) + 1 : rest.length,
    "first-child": childIndexes.length ? Math.min(...childIndexes) : rest.length,
  }[drop.placement];
  return [...rest.slice(0, insertAt), moved, ...rest.slice(insertAt)];
}
