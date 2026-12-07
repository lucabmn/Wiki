import { describe, expect, it } from "vite-plus/test";
import {
  applyMove,
  buildTree,
  isInvalidDrop,
  moveInput,
  type TreeNode,
  type TreePage,
  visibleRows,
} from "./page-tree.ts";

const page = (id: string, parentId: string | null = null): TreePage => ({
  id,
  parentId,
  spaceId: "s",
  title: id,
  icon: null,
  position: id,
  status: "published",
  isMemory: false,
  restricted: false,
  updatedAt: new Date(0),
});

// Position order on purpose puts a child (c1) before its parent (c).
const pages = [page("a"), page("c1", "c"), page("b"), page("c"), page("c2", "c")];

const shape = (nodes: TreeNode[]): unknown =>
  nodes.map((n) => (n.children.length ? [n.id, shape(n.children)] : n.id));

describe("page tree", () => {
  it("nests by parent and keeps sibling order", () => {
    expect(shape(buildTree(pages))).toEqual(["a", "b", ["c", ["c1", "c2"]]]);
  });

  it("lists only rows under open parents", () => {
    const tree = buildTree(pages);
    expect(visibleRows(tree, () => false).map((r) => r.node.id)).toEqual(["a", "b", "c"]);
    expect(visibleRows(tree, (id) => id === "c").map((r) => [r.node.id, r.depth])).toEqual([
      ["a", 0],
      ["b", 0],
      ["c", 0],
      ["c1", 1],
      ["c2", 1],
    ]);
  });

  it("moves optimistically before, after, inside and as first child", () => {
    const tree = (list: TreePage[]) => shape(buildTree(list));
    expect(tree(applyMove(pages, "a", { targetId: "c", placement: "after" }))).toEqual([
      "b",
      ["c", ["c1", "c2"]],
      "a",
    ]);
    expect(tree(applyMove(pages, "c", { targetId: "a", placement: "before" }))).toEqual([
      ["c", ["c1", "c2"]],
      "a",
      "b",
    ]);
    expect(tree(applyMove(pages, "a", { targetId: "c", placement: "inside" }))).toEqual([
      "b",
      ["c", ["c1", "c2", "a"]],
    ]);
    expect(tree(applyMove(pages, "b", { targetId: "c", placement: "first-child" }))).toEqual([
      "a",
      ["c", ["b", "c1", "c2"]],
    ]);
    expect(tree(applyMove(pages, "c2", { targetId: "a", placement: "inside" }))).toEqual([
      ["a", ["c2"]],
      "b",
      ["c", ["c1"]],
    ]);
  });

  it("refuses to move a page into its own subtree", () => {
    expect(isInvalidDrop(pages, "c", { targetId: "c1", placement: "inside" })).toBe(true);
    expect(isInvalidDrop(pages, "c", { targetId: "c", placement: "after" })).toBe(true);
    expect(applyMove(pages, "c", { targetId: "c2", placement: "before" })).toEqual(pages);
  });

  it("maps drops to page.move arguments", () => {
    expect(moveInput(pages, { targetId: "c1", placement: "before" })).toEqual({
      parentId: "c",
      beforeId: "c1",
    });
    expect(moveInput(pages, { targetId: "a", placement: "after" })).toEqual({ parentId: null, afterId: "a" });
    expect(moveInput(pages, { targetId: "c", placement: "inside" })).toEqual({ parentId: "c" });
    expect(moveInput(pages, { targetId: "c", placement: "first-child" })).toEqual({
      parentId: "c",
      afterId: null,
    });
  });
});
