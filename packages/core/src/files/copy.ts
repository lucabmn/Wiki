import { randomBytes } from "node:crypto";
import type { Database } from "@octavo/db";
import { file, type TiptapNode } from "@octavo/db/schema";
import { env } from "@octavo/env";
import { createId } from "@paralleldrive/cuid2";
import { DomainError, invalid } from "../errors.ts";
import type { Principal } from "../principal.ts";
import { type FileRecord, fileUrl, getFile } from "./service.ts";
import { type StorageDriver, storageFromEnv } from "./storage.ts";

/*
 * Files belong to one page and follow its access. Content that moves into a copy or a template therefore
 * needs files of its own: new bytes, a new row, and the new ids in the document.
 */

const MAX_FILES = 300;
const MAX_BYTES = 500 * 1_048_576;

const FILE_PATH = /^\/api\/files\/([A-Za-z0-9_-]{1,64})(?=$|[/?#])/;

let fromEnv: StorageDriver | undefined;
/** The configured storage, for callers without one of their own. */
export const defaultStorage = (): StorageDriver => (fromEnv ??= storageFromEnv(env));

/** Rewrites every file reference (images, attachments, links) with `swap`, which returns the id to use. */
function mapFiles(node: TiptapNode, swap: (id: string) => string): TiptapNode {
  const path = (value: unknown) =>
    typeof value === "string" ? value.replace(FILE_PATH, (_match, id: string) => fileUrl(swap(id))) : value;
  const attrs = node.attrs && {
    ...node.attrs,
    ...(typeof node.attrs.fileId === "string" && node.attrs.fileId
      ? { fileId: swap(node.attrs.fileId) }
      : {}),
    ...("src" in node.attrs ? { src: path(node.attrs.src) } : {}),
  };
  return {
    ...node,
    ...(attrs ? { attrs } : {}),
    ...(node.marks
      ? {
          marks: node.marks.map((mark) =>
            mark.type === "link" && mark.attrs
              ? { ...mark, attrs: { ...mark.attrs, href: path(mark.attrs.href) } }
              : mark,
          ),
        }
      : {}),
    ...(node.content ? { content: node.content.map((child) => mapFiles(child, swap)) } : {}),
  };
}

/** Distinct ids of the files a document shows or links to. */
export function fileIdsOf(doc: TiptapNode): string[] {
  const ids = new Set<string>();
  mapFiles(doc, (id) => {
    ids.add(id);
    return id;
  });
  return [...ids];
}

export type FileCopies = {
  /** The document with the ids of the copies. */
  content: TiptapNode;
  /** Inserts the rows, once the page exists. */
  attach: (db: Database, pageId: string | null) => Promise<void>;
};

type CopyOptions = {
  only?: (source: FileRecord) => boolean;
  /** Start of the storage keys. */
  prefix?: string;
};

export type CopySession = {
  copy: (doc: TiptapNode, options?: CopyOptions) => Promise<FileCopies>;
  /** Removes the stored bytes again when the write they were made for fails. */
  discard: () => Promise<void>;
};

/**
 * Copies files the caller can read. References to files they cannot read, that `only` leaves out or whose
 * bytes are gone stay as they are, so a copy never shows more than its source did.
 */
export function copyFiles(db: Database, storage: StorageDriver, principal: Principal): CopySession {
  const keys: string[] = [];
  let bytes = 0;
  return {
    async copy(doc: TiptapNode, { only, prefix }: CopyOptions = {}) {
      const rows: (typeof file.$inferInsert)[] = [];
      const copies = new Map<string, string>();
      for (const id of fileIdsOf(doc)) {
        const source = await getFile(db, principal, id).catch((error: unknown) => {
          if (error instanceof DomainError) return null;
          throw error;
        });
        if (!source || (only && !only(source))) continue;
        bytes += source.size;
        if (keys.length >= MAX_FILES || bytes > MAX_BYTES)
          throw invalid("file.copy_too_much", "This has too many or too large files to copy at once.");
        const body = await storage.get(source.storageKey);
        if (!body) continue;
        const now = new Date();
        const folder = prefix ?? `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/`;
        const ext = /\.[a-z0-9]+$/.exec(source.storageKey)?.[0] ?? "";
        const storageKey = `${folder}${randomBytes(18).toString("base64url")}${ext}`;
        await storage.put(
          storageKey,
          new Uint8Array(await new Response(body).arrayBuffer()),
          source.mimeType,
        );
        keys.push(storageKey);
        const copyId = createId();
        copies.set(id, copyId);
        const { createdAt: _at, ...rest } = source;
        rows.push({ ...rest, id: copyId, storageKey, uploaderId: principal.userId, pageId: null });
      }
      return {
        content: copies.size ? mapFiles(doc, (id) => copies.get(id) ?? id) : doc,
        attach: async (tx, pageId) => {
          if (rows.length) await tx.insert(file).values(rows.map((row) => ({ ...row, pageId })));
        },
      };
    },
    async discard() {
      for (const key of keys) await storage.delete(key).catch(() => undefined);
    },
  };
}
