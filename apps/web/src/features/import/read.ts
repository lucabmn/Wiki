import { extensionOf, ImageBag, isBlank, isImagePath } from "./doc.ts";
import { loadDocx, loadHtml, loadPdf, loadText, loadZip } from "./parsers.ts";
import { kindOf, planPages, type PlanFile, withoutDuplicateTables } from "./plan.ts";
import {
  type DocKind,
  type ImportItem,
  ImportProblem,
  MAX_FILE_BYTES,
  MAX_FILES,
  MAX_TOTAL_BYTES,
  type ParsedDoc,
  type Problem,
} from "./types.ts";

/** Saved pages travel as JSON; serverless hosts refuse request bodies above 4.5 MB. */
const MAX_DOC_BYTES = 4_000_000;

type Bytes = Uint8Array<ArrayBuffer>;
type Source = { path: string; bytes: Bytes; file: File | null };

export type ReadResult = {
  items: ImportItem[];
  /** For links to files that were merged into another one. */
  aliases: Map<string, string>;
  /** Files inside archives that cannot become pages (spreadsheets, videos, …). */
  ignored: number;
};

async function parse(
  kind: DocKind,
  { path, bytes }: Source,
  images: ReadonlyMap<string, Bytes>,
  signal: AbortSignal,
): Promise<ParsedDoc> {
  if (!bytes.length) throw new ImportProblem("empty");
  if (kind === "pdf") return (await loadPdf()).parsePdf(bytes, signal);
  if (kind === "docx") {
    const doc = await (await loadDocx()).parseDocx(bytes, path, signal);
    if (!doc.title && isBlank(doc.content)) throw new ImportProblem("empty");
    return doc;
  }
  const { decodeText, parseCsvDoc, parseMarkdown, parsePlainText } = await loadText();
  const text = decodeText(bytes);
  if (kind === "text") return parsePlainText(text);
  if (kind === "csv") return parseCsvDoc(text);
  const bag = new ImageBag((target) => images.get(target));
  if (kind === "markdown") return parseMarkdown(text, path, bag);
  return (await loadHtml()).parseHtml(text, path, bag);
}

const problemOf = (error: unknown): Problem => (error instanceof ImportProblem ? error.problem : "damaged");

/** Reads everything that was chosen, archives included, and plans the pages. Nothing is saved yet. */
export async function readFiles(
  files: File[],
  { signal, onProgress }: { signal: AbortSignal; onProgress: (done: number, total: number) => void },
): Promise<ReadResult> {
  const sources: Source[] = [];
  const failed: PlanFile[] = [];
  const images = new Map<string, Bytes>();
  const budget = { left: MAX_TOTAL_BYTES };
  let ignored = 0;
  const fail = (path: string, problem: Problem) =>
    failed.push({ path, kind: kindOf(path) ?? "other", doc: null, original: null, problem });

  const readArchive = async (bytes: Bytes, dir: string, nested: boolean) => {
    const { readZip } = await loadZip();
    const isArchive = (path: string) => nested && extensionOf(path) === "zip";
    const zip = await readZip(bytes, {
      want: (path) => kindOf(path) !== null || isImagePath(path) || isArchive(path),
      budget,
      signal,
    });
    ignored += zip.ignored.length;
    for (const entry of zip.failed) fail(`${dir}/${entry.path}`, entry.problem);
    for (const entry of zip.entries) {
      const path = `${dir}/${entry.path}`;
      // Notion splits large exports into archives inside the archive; they share one folder tree.
      if (isArchive(entry.path))
        await readArchive(entry.bytes, path.split("/").slice(0, -1).join("/"), false);
      else if (isImagePath(entry.path)) images.set(path, entry.bytes);
      else sources.push({ path, bytes: entry.bytes, file: null });
    }
  };

  const names = new Set<string>();
  for (const [index, file] of files.entries()) {
    signal.throwIfAborted();
    // Two chosen files may share a name (from different folders).
    let path = `files/${file.name.normalize("NFC")}`;
    if (names.has(path)) path = `files-${index}/${file.name.normalize("NFC")}`;
    names.add(path);
    const archive = extensionOf(file.name) === "zip";
    if (!archive && !kindOf(file.name)) {
      if (isImagePath(path) && file.size <= MAX_FILE_BYTES)
        images.set(path, new Uint8Array(await file.arrayBuffer()));
      else fail(path, extensionOf(file.name) === "doc" ? "legacy_word" : "unsupported");
      continue;
    }
    if (file.size > (archive ? MAX_TOTAL_BYTES : MAX_FILE_BYTES)) {
      fail(path, "too_large");
      continue;
    }
    if (!archive && (budget.left -= file.size) < 0) {
      fail(path, "total_too_large");
      continue;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!archive) sources.push({ path, bytes, file });
      else {
        const before = sources.length + failed.length;
        await readArchive(bytes, `zip-${index}`, true);
        if (sources.length + failed.length === before) fail(path, "nothing_found");
      }
    } catch (error) {
      signal.throwIfAborted();
      fail(path, problemOf(error));
    }
  }

  const { paths, aliases } = withoutDuplicateTables(sources.map((source) => source.path));
  const kept = new Set(paths);
  let documents = sources.filter((source) => kept.has(source.path));

  // Confluence names each page's parent in the page itself; its index and attachment folders are no pages.
  const parents = new Map<string, string | null>();
  if (documents.some((source) => kindOf(source.path) === "html")) {
    const [{ decodeText }, { confluenceParent }] = await Promise.all([loadText(), loadHtml()]);
    const roots = new Set<string>();
    for (const source of documents) {
      if (kindOf(source.path) !== "html") continue;
      const parent = confluenceParent(decodeText(source.bytes), source.path);
      if (parent === undefined) continue;
      parents.set(source.path, parent);
      roots.add(source.path.split("/").slice(0, -1).join("/"));
    }
    const all = documents.length;
    documents = documents.filter(
      ({ path }) =>
        ![...roots].some((root) => path === `${root}/index.html` || path.startsWith(`${root}/attachments/`)),
    );
    ignored += all - documents.length - roots.size;
  }
  if (documents.length > MAX_FILES) throw new ImportProblem("too_many");

  const planned: PlanFile[] = [];
  for (const [index, source] of documents.entries()) {
    signal.throwIfAborted();
    onProgress(index, documents.length);
    const kind = kindOf(source.path) as DocKind;
    try {
      const doc = await parse(kind, source, images, signal);
      if (new TextEncoder().encode(JSON.stringify(doc.content)).length > MAX_DOC_BYTES)
        throw new ImportProblem("too_long");
      const name = source.path.split("/").pop() ?? source.path;
      const keep = kind === "docx" || kind === "pdf" || Boolean(doc.droppedRows);
      planned.push({
        path: source.path,
        kind,
        doc,
        original: keep ? (source.file ?? new File([source.bytes], name)) : null,
        problem: null,
        ...(parents.has(source.path) ? { parentPath: parents.get(source.path) ?? null } : {}),
      });
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof ImportProblem)) console.error("[import]", source.path, error);
      fail(source.path, problemOf(error));
    }
    // Parsing runs on the main thread; let the progress paint.
    await new Promise((resolve) => setTimeout(resolve));
  }
  return { items: planPages([...planned, ...failed]), aliases, ignored: Math.max(0, ignored) };
}
