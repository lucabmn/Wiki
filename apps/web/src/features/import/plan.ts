import { extensionOf } from "./doc.ts";
import type { DocKind, ImportItem, ParsedDoc, Problem } from "./types.ts";

const KINDS: Record<string, DocKind> = {
  docx: "docx",
  pdf: "pdf",
  md: "markdown",
  markdown: "markdown",
  txt: "text",
  html: "html",
  htm: "html",
  csv: "csv",
};
export const kindOf = (path: string): DocKind | null => KINDS[extensionOf(path)] ?? null;
/** File types the picker offers. */
export const ACCEPT = [...Object.keys(KINDS), "zip"].map((ext) => `.${ext}`).join(",");

const baseName = (path: string) => path.split("/").pop() ?? path;
const dirName = (path: string) => path.split("/").slice(0, -1).join("/");
const stem = (path: string) => baseName(path).replace(/\.[^.]+$/, "");
/** Notion appends the page id (32 hex digits) to every file and folder name. */
const withoutId = (name: string) => name.replace(/[\s_-]+[0-9a-f]{32}$/i, "").trim() || name;

/** A readable title from a file or folder name. */
export const titleFromName = (name: string) =>
  withoutId(kindOf(name) ? stem(name) : baseName(name))
    .trim()
    .slice(0, 200);

/** Folders export tools wrap everything in; they say nothing about the content. */
const isWrapper = (name: string) =>
  /^Export(Block)?-[0-9a-f-]{8,}/i.test(name) || name === "Private & Shared" || name === "Private _ Shared";

/** Notion writes a database twice: the current view and, as `…_all.csv`, every row. Only the latter counts. */
export function withoutDuplicateTables(paths: string[]): { paths: string[]; aliases: Map<string, string> } {
  const all = new Set(paths);
  const aliases = new Map<string, string>();
  for (const path of paths) {
    const complete = path.replace(/\.csv$/i, "_all.csv");
    if (complete !== path && all.has(complete)) aliases.set(path, complete);
  }
  return { paths: paths.filter((path) => !aliases.has(path)), aliases };
}

export type PlanFile = {
  path: string;
  kind: DocKind | "other";
  doc: ParsedDoc | null;
  original: File | null;
  problem: Problem | null;
  /** The parent page's file as the export itself names it (Confluence breadcrumbs); null: a top-level page. */
  parentPath?: string | null;
};

const byName = new Intl.Collator(["de", "en"], { numeric: true, sensitivity: "base" });

type Node = { path: string; title: string; file: PlanFile | null; parent: Node | null; children: Node[] };

/**
 * Turns files into the page tree, parents before children. A folder belongs to the document of the same name
 * next to it (`Page 1a2b….md` and `Page 1a2b…/` or `Page/`), otherwise it becomes a page of its own.
 */
export function planPages(files: PlanFile[]): ImportItem[] {
  const byPath = new Map<string, Node>();
  const byStem = new Map<string, Node>();
  const byTitle = new Map<string, Node>();
  const key = (dir: string, name: string) => `${dir}/${name.toLowerCase()}`;
  for (const file of files) {
    const node: Node = {
      path: file.path,
      title: file.doc?.title ?? (file.kind === "other" ? baseName(file.path) : titleFromName(file.path)),
      file,
      parent: null,
      children: [],
    };
    byPath.set(file.path, node);
    if (file.problem) continue;
    const name = file.kind === "csv" ? stem(file.path).replace(/_all$/i, "") : stem(file.path);
    if (file.kind === "csv" && !file.doc?.title) node.title = titleFromName(name);
    const exact = key(dirName(file.path), name);
    const loose = key(dirName(file.path), withoutId(name));
    if (!byStem.has(exact)) byStem.set(exact, node);
    if (!byTitle.has(loose)) byTitle.set(loose, node);
  }

  const folders = new Map<string, Node | null>();
  /** The page a folder stands for; null at the top. */
  const folderNode = (dir: string): Node | null => {
    if (!dir.includes("/")) return null;
    const known = folders.get(dir);
    if (known !== undefined) return known;
    const name = baseName(dir);
    const parentDir = dirName(dir);
    let node = byStem.get(key(parentDir, name)) ?? byTitle.get(key(parentDir, withoutId(name))) ?? null;
    if (!node) {
      const parent = folderNode(parentDir);
      if (isWrapper(name)) node = parent;
      else node = { path: dir, title: titleFromName(name) || name, file: null, parent, children: [] };
    }
    folders.set(dir, node);
    return node;
  };

  for (const node of byPath.values()) {
    const parentPath = node.file?.parentPath;
    node.parent =
      parentPath === undefined
        ? folderNode(dirName(node.path))
        : (parentPath && byPath.get(parentPath)) || null;
  }

  // A page cannot sit below itself; broken exports fall back to the top level.
  for (const node of byPath.values()) {
    const seen = new Set<Node>([node]);
    for (let up = node.parent; up; up = up.parent) {
      if (seen.has(up)) {
        node.parent = null;
        break;
      }
      seen.add(up);
    }
  }

  const roots: Node[] = [];
  const attached = new Set<Node>();
  const attach = (node: Node) => {
    if (attached.has(node)) return;
    attached.add(node);
    if (node.parent) {
      node.parent.children.push(node);
      attach(node.parent);
    } else roots.push(node);
  };
  for (const node of byPath.values()) attach(node);

  const items: ImportItem[] = [];
  const visit = (nodes: Node[], parentId: string | null, depth: number) => {
    for (const node of nodes.sort((a, b) => byName.compare(a.title, b.title))) {
      const id = `i${items.length}`;
      items.push({
        id,
        path: node.path,
        kind: node.file?.kind ?? "folder",
        fileName: baseName(node.path),
        parentId,
        depth,
        title: node.title,
        doc: node.file?.doc ?? null,
        original: node.file?.original ?? null,
        problem: node.file?.problem ?? null,
      });
      visit(node.children, id, depth + 1);
    }
  };
  visit(roots, null, 0);
  return items;
}

/** The nearest page above that is part of the import; children of a page left out move up. */
export function selectedParent(
  item: ImportItem,
  byId: ReadonlyMap<string, ImportItem>,
  selected: ReadonlySet<string>,
): string | null {
  let up = item.parentId;
  while (up && !selected.has(up)) up = byId.get(up)?.parentId ?? null;
  return up;
}

/** Ids of an item and everything below it; `items` is in tree order. */
export function withDescendants(items: ImportItem[], id: string): string[] {
  const at = items.findIndex((item) => item.id === id);
  const first = items[at];
  if (!first) return [];
  let end = at + 1;
  while (end < items.length && (items[end] as ImportItem).depth > first.depth) end++;
  return items.slice(at, end).map((item) => item.id);
}
