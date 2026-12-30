import { createHash, randomBytes } from "node:crypto";
import type { Database } from "@octavo/db";
import { type AccessLevel, file, pageTemplate, space } from "@octavo/db/schema";
import { and, eq } from "drizzle-orm";
import { atLeast, canEditPages, pageAccessFor } from "../access.ts";
import { appendAudit, type RequestMeta } from "../audit.ts";
import { forbidden, notFound } from "../errors.ts";
import type { Principal } from "../principal.ts";
import { readableTemplateCondition, templateOfKey } from "../template-access.ts";
import { processImage } from "./images.ts";
import type { StorageDriver } from "./storage.ts";
import { cleanFileName, sniffUpload, UploadRejected } from "./validate.ts";

export type FileRecord = typeof file.$inferSelect;

/** What the API returns after an upload and what image nodes reference. */
export type UploadedFile = {
  id: string;
  url: string;
  name: string;
  mimeType: string;
  size: number;
  width: number | null;
  height: number | null;
};

export const fileUrl = (id: string) => `/api/files/${id}`;

export const toUploaded = (f: FileRecord): UploadedFile => ({
  id: f.id,
  url: fileUrl(f.id),
  name: f.name,
  mimeType: f.mimeType,
  size: f.size,
  width: f.width,
  height: f.height,
});

/**
 * Read access to one file. Same workspace and the read scope always; a file attached to a page
 * additionally needs read access to that page (`pageLevel` is the caller's level in its space, null when
 * the page is invisible to them, restrictions included).
 */
export function canReadFile(
  principal: Principal,
  target: { organizationId: string; pageId: string | null },
  pageLevel: AccessLevel | null,
): boolean {
  if (target.organizationId !== principal.organizationId) return false;
  if (!principal.scopes.includes("wiki:read")) return false;
  return target.pageId === null || atLeast(pageLevel, "read");
}

/**
 * Uploading into a page needs edit rights there (and no edit restriction keeping the caller out); loose
 * uploads need a non-viewer workspace role.
 */
export function canUploadFile(
  principal: Principal,
  pageLevel: AccessLevel | null,
  hasPage: boolean,
  editBlocked = false,
): boolean {
  if (!principal.scopes.includes("wiki:write")) return false;
  return hasPage ? canEditPages(pageLevel, principal) && !editBlocked : principal.role !== "viewer";
}

type PageAccess = { level: AccessLevel; editBlocked: boolean; isPrivate: boolean };

/** The caller's access to a page of their workspace (trashed too), or null when it is missing or invisible. */
async function pageAccess(db: Database, principal: Principal, pageId: string): Promise<PageAccess | null> {
  const access = await pageAccessFor(db, principal, pageId, { trashed: "any" });
  return access
    ? { level: access.level, editBlocked: access.editBlocked, isPrivate: access.space.kind === "personal" }
    : null;
}

export type UploadInput = { name: string; bytes: Uint8Array; pageId?: string | null };

export async function uploadFile(
  db: Database,
  storage: StorageDriver,
  principal: Principal,
  input: UploadInput,
  options: { maxBytes: number },
  meta?: RequestMeta,
): Promise<UploadedFile> {
  const pageId = input.pageId || null;
  const access = pageId ? await pageAccess(db, principal, pageId) : null;
  const level = access?.level ?? null;
  if (pageId && level === null) throw notFound("page");
  if (!canUploadFile(principal, level, Boolean(pageId), access?.editBlocked)) {
    throw forbidden("file.upload_not_allowed", "You cannot upload files here.");
  }
  if (input.bytes.byteLength > options.maxBytes) {
    const maxMb = Math.floor(options.maxBytes / 1_048_576);
    throw new UploadRejected(413, `Files can be at most ${maxMb} MB.`, { reason: "upload.too_large", maxMb });
  }

  const sniffed = await sniffUpload(input.bytes, input.name);
  const image = sniffed.kind === "document" ? null : await processImage(input.bytes, sniffed.mimeType);
  const bytes = image?.bytes ?? input.bytes;
  const now = new Date();
  // Random, unguessable and unrelated to the file name; the prefix keeps folders small.
  const storageKey = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${randomBytes(18).toString("base64url")}.${sniffed.ext}`;
  await storage.put(storageKey, bytes, sniffed.mimeType);

  const name = cleanFileName(input.name, sniffed.ext);
  const [row] = await db
    .insert(file)
    .values({
      organizationId: principal.organizationId,
      uploaderId: principal.userId,
      pageId,
      name,
      mimeType: sniffed.mimeType,
      size: bytes.byteLength,
      storageKey,
      width: image?.width ?? null,
      height: image?.height ?? null,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    })
    .returning();
  if (!row) throw new Error("File insert returned no row");
  // Admins read the audit log; what someone attaches to a private note is none of their business.
  if (!access?.isPrivate) {
    await appendAudit(
      db,
      principal,
      {
        action: "file.upload",
        target: { type: "file", id: row.id, label: name },
        metadata: { pageId, mimeType: row.mimeType, size: row.size },
      },
      meta,
    );
  }
  return toUploaded(row);
}

/** Loads a file row after the access check; invisible and missing files look the same. */
export async function getFile(db: Database, principal: Principal, id: string): Promise<FileRecord> {
  const [row] = await db
    .select()
    .from(file)
    .where(and(eq(file.id, id), eq(file.organizationId, principal.organizationId)))
    .limit(1);
  if (!row) throw notFound("file");
  const level = row.pageId ? ((await pageAccess(db, principal, row.pageId))?.level ?? null) : null;
  if (!canReadFile(principal, row, level)) throw notFound("file");
  // Files of a template belong to no page; they follow the template, and vanish with it.
  const templateId = row.pageId ? null : templateOfKey(row.storageKey);
  if (templateId) {
    const [template] = await db
      .select({ id: pageTemplate.id })
      .from(pageTemplate)
      .leftJoin(space, eq(space.id, pageTemplate.spaceId))
      .where(and(eq(pageTemplate.id, templateId), readableTemplateCondition(principal)))
      .limit(1);
    if (!template) throw notFound("file");
  }
  return row;
}
