import { posix } from "node:path";
import type { Database } from "@octavo/db";
import { file, page, space, type TiptapNode } from "@octavo/db/schema";
import { env } from "@octavo/env";
import { and, eq, inArray, isNull, sum } from "drizzle-orm";
import { assert, canManageSpace, readablePageCondition, spaceAccessFor } from "../access.ts";
import { appendAudit, type RequestMeta } from "../audit.ts";
import { dayOfHref, personOfHref } from "../chips.ts";
import { DomainError, invalid, notFound } from "../errors.ts";
import { type FileRecord, getFile } from "../files/service.ts";
import type { StorageDriver } from "../files/storage.ts";
import { linkedPageId } from "../links.ts";
import { tiptapToMarkdown } from "../markdown.ts";
import { type PageSummary, pageTree } from "../pages.ts";
import type { Principal } from "../principal.ts";
import { safeFileName, uniqueNames } from "./names.ts";

/*
 * A space as a ZIP of Markdown files. Subpages sit in a folder named like their page, next to it, which is
 * also how Octavo's own import reads an archive. Pages are read in small batches and files are streamed, so
 * the size of the space does not matter for memory.
 */

const BATCH = 20;
/** The classic ZIP format ends at 4 GB. */
const MAX_BYTES = 3.5 * 1024 ** 3;
const MAX_GB = 3.5;
const IMAGES = "images";
const FILES = "files";

type Entry = {
  path: string;
  modified: Date;
  /** Text is compressed; pictures and documents already are. */
  body: string | ReadableStream<Uint8Array>;
};

/** Writes entries into one ZIP and yields its bytes as they come. */
async function* zipped(entries: AsyncIterable<Entry>): AsyncGenerator<Uint8Array> {
  const { Zip, ZipDeflate, ZipPassThrough } = await import("fflate");
  let out: Uint8Array[] = [];
  let failed: Error | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) failed = error;
    else out.push(chunk);
  });
  const drain = function* () {
    if (failed) throw failed;
    const ready = out;
    out = [];
    yield* ready;
  };
  for await (const entry of entries) {
    const text = typeof entry.body === "string";
    const item = text ? new ZipDeflate(entry.path, { level: 6 }) : new ZipPassThrough(entry.path);
    // ZIP cannot date anything before 1980.
    item.mtime = entry.modified.getUTCFullYear() < 1981 ? new Date() : entry.modified;
    zip.add(item);
    if (typeof entry.body === "string") item.push(new TextEncoder().encode(entry.body), true);
    else {
      const reader = entry.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          item.push(value);
          yield* drain();
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      item.push(new Uint8Array(), true);
    }
    yield* drain();
  }
  zip.end();
  yield* drain();
}

function streamOf(chunks: AsyncGenerator<Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const { done, value } = await chunks.next();
          if (done) controller.close();
          else controller.enqueue(value);
        } catch (error) {
          console.error("[export]", error);
          controller.error(error);
        }
      },
      async cancel() {
        await chunks.return(undefined);
      },
    },
    // Nothing is read ahead of the browser.
    { highWaterMark: 0 },
  );
}

/** `Handbook.md`, its subpages in `Handbook/`: a path for every page, parents first. */
export function pagePaths(pages: PageSummary[], untitled: string): Map<string, string> {
  const children = new Map<string | null, PageSummary[]>();
  const known = new Set(pages.map((p) => p.id));
  for (const p of pages) {
    // A page below one the caller cannot read moves up instead of disappearing.
    const parent = p.parentId && known.has(p.parentId) ? p.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), p]);
  }
  const paths = new Map<string, string>();
  const unique = uniqueNames();
  // The two folders for files are taken at the top.
  unique("", IMAGES);
  unique("", FILES);
  const visit = (parent: string | null, folder: string) => {
    for (const p of children.get(parent) ?? []) {
      const name = unique(folder, safeFileName(p.title, untitled));
      paths.set(p.id, `${folder}${name}.md`);
      visit(p.id, `${folder}${name}/`);
    }
  };
  visit(null, "");
  return paths;
}

const FILE_PATH = /^\/api\/files\/([A-Za-z0-9_-]{1,64})(?:[?#].*)?$/;
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const fileIdIn = (href: unknown) => FILE_PATH.exec(text(href))?.[1] ?? null;
const fileIdOf = (node: TiptapNode) => text(node.attrs?.fileId) || fileIdIn(node.attrs?.src);

/** A link from one file of the archive to another. */
const relative = (from: string, to: string) =>
  posix
    .relative(posix.dirname(from), to)
    .split("/")
    .map((part) => encodeURIComponent(part).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29")))
    .join("/");

/** Page content for a file at `path`: links and pictures point into the archive, or to the wiki itself. */
export function archivedDoc(
  doc: TiptapNode,
  path: string,
  pageAt: (id: string) => string | undefined,
  fileAt: (id: string) => string | undefined,
): TiptapNode {
  const href = (raw: unknown): string | null => {
    const value = text(raw);
    if (personOfHref(value) || dayOfHref(value)) return null;
    const target = pageAt(linkedPageId(value) ?? "") ?? fileAt(fileIdIn(value) ?? "");
    if (target) return relative(path, target);
    return value.startsWith("/") && !value.startsWith("//") ? env.APP_URL.replace(/\/+$/, "") + value : value;
  };
  const visit = (node: TiptapNode): TiptapNode[] => {
    if (node.type === "image") {
      const target = fileAt(fileIdOf(node) ?? "");
      return [
        target ? { ...node, attrs: { ...node.attrs, fileId: null, src: relative(path, target) } } : node,
      ];
    }
    if (node.type === "attachment") {
      const target = fileAt(fileIdOf(node) ?? "");
      if (!target) return [];
      const link = { type: "link", attrs: { href: relative(path, target) } };
      const name = text(node.attrs?.name) || posix.basename(target);
      return [{ type: "paragraph", content: [{ type: "text", text: name, marks: [link] }] }];
    }
    const marks = node.marks?.flatMap((mark) => {
      if (mark.type !== "link") return [mark];
      const to = href(mark.attrs?.href);
      return to ? [{ ...mark, attrs: { ...mark.attrs, href: to } }] : [];
    });
    return [
      {
        ...node,
        ...(marks ? { marks } : {}),
        ...(node.content ? { content: node.content.flatMap(visit) } : {}),
      },
    ];
  };
  return visit(doc)[0] ?? { type: "doc", content: [] };
}

function fileIdsIn(doc: TiptapNode): string[] {
  const ids: string[] = [];
  const visit = (node: TiptapNode) => {
    const own = node.type === "image" || node.type === "attachment" ? fileIdOf(node) : null;
    if (own) ids.push(own);
    for (const mark of node.marks ?? []) {
      const linked = mark.type === "link" ? fileIdIn(mark.attrs?.href) : null;
      if (linked) ids.push(linked);
    }
    for (const child of node.content ?? []) visit(child);
  };
  visit(doc);
  return ids;
}

export type SpaceExport = { name: string; stream: ReadableStream<Uint8Array> };

/** The space, when the caller may export it and it fits into one archive; throws otherwise. */
export async function exportableSpace(db: Database, principal: Principal, spaceId: string) {
  assert(principal.via === "session", "api.browser_only", "Export spaces in Octavo in your browser.");
  const access = await spaceAccessFor(db, principal, spaceId);
  if (!access?.level || access.space.kind !== "standard" || access.space.archivedAt) throw notFound("space");
  assert(
    canManageSpace(access.level, principal),
    "space.manager_only",
    "Only people who manage this space can export it.",
  );
  const [total] = await db
    .select({ bytes: sum(file.size).mapWith(Number) })
    .from(file)
    .innerJoin(page, eq(page.id, file.pageId))
    .where(and(eq(page.spaceId, spaceId), isNull(page.deletedAt)));
  if ((total?.bytes ?? 0) > MAX_BYTES) {
    throw invalid(
      "export.space_too_large",
      `This space is larger than ${MAX_GB} GB with its files, too large for one ZIP.`,
      { maxGb: MAX_GB },
    );
  }
  return access.space;
}

/**
 * Starts the export of a shared space for someone who manages it. Contains the pages they can read, drafts
 * included, and the files on them. Access is checked again for every batch while the archive is written.
 */
export async function exportSpace(
  db: Database,
  storage: StorageDriver,
  principal: Principal,
  spaceId: string,
  words: { untitled: string },
  meta?: RequestMeta,
): Promise<SpaceExport> {
  const target = await exportableSpace(db, principal, spaceId);
  const pages = await pageTree(db, principal, spaceId);
  await appendAudit(
    db,
    principal,
    {
      action: "space.export",
      target: { type: "space", id: spaceId, label: target.name },
      metadata: { pages: pages.length },
    },
    meta,
  );

  const paths = pagePaths(pages, words.untitled);
  const unique = uniqueNames();
  /** Files met so far, with their place in the archive; null for those the caller cannot read. */
  const files = new Map<string, { path: string; record: FileRecord } | null>();
  const placeFile = async (id: string) => {
    if (files.has(id)) return;
    try {
      const record = await getFile(db, principal, id);
      const folder = record.mimeType.startsWith("image/") ? IMAGES : FILES;
      const { name, ext } = posix.parse(record.name);
      const path = `${folder}/${unique(folder, safeFileName(name, "file"), ext.replace(/[^.\w]/g, ""))}`;
      files.set(id, { path, record });
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      files.set(id, null);
    }
  };

  async function* entries(): AsyncGenerator<Entry> {
    const ids = [...paths.keys()];
    for (let i = 0; i < ids.length; i += BATCH) {
      const rows = await db
        .select({ id: page.id, title: page.title, content: page.content, updatedAt: page.updatedAt })
        .from(page)
        .innerJoin(space, eq(space.id, page.spaceId))
        .where(
          and(
            inArray(page.id, ids.slice(i, i + BATCH)),
            isNull(page.deletedAt),
            readablePageCondition(principal),
          ),
        );
      for (const row of rows) {
        const path = paths.get(row.id);
        if (!path) continue;
        for (const id of fileIdsIn(row.content)) await placeFile(id);
        const doc = archivedDoc(
          row.content,
          path,
          (id) => paths.get(id),
          (id) => files.get(id)?.path,
        );
        const title = tiptapToMarkdown({
          type: "doc",
          content: [
            {
              type: "heading",
              attrs: { level: 1 },
              content: [{ type: "text", text: row.title.trim() || words.untitled }],
            },
          ],
        });
        yield { path, modified: row.updatedAt, body: `${title}\n${tiptapToMarkdown(doc)}` };
      }
    }
    for (const placed of files.values()) {
      const body = placed && (await storage.get(placed.record.storageKey));
      if (body) yield { path: placed.path, modified: placed.record.createdAt, body };
    }
  }
  return {
    name: `${safeFileName(target.name, "octavo")}.zip`,
    stream: streamOf(zipped(entries())),
  };
}
