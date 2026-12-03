import { createHash, randomBytes } from "node:crypto";
import type { Database } from "@octavo/db";
import { file, page } from "@octavo/db/schema";
import { and, eq } from "drizzle-orm";
import { canEditPages, canReadSpace, type SpaceRole, spaceRoleFor } from "../access.ts";
import { appendAudit, type RequestMeta } from "../audit.ts";
import { forbidden, notFound } from "../errors.ts";
import type { Principal } from "../principal.ts";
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
 * additionally needs read access to that page's space (`pageRole` is the caller's role there,
 * null when the space is invisible to them).
 */
export function canReadFile(
  principal: Principal,
  target: { organizationId: string; pageId: string | null },
  pageRole: SpaceRole | null,
): boolean {
  if (target.organizationId !== principal.organizationId) return false;
  if (!principal.scopes.includes("wiki:read")) return false;
  return target.pageId === null || canReadSpace(pageRole, principal);
}

/** Uploading into a page needs edit rights there; loose uploads need a non-viewer workspace role. */
export function canUploadFile(principal: Principal, pageRole: SpaceRole | null, hasPage: boolean): boolean {
  if (!principal.scopes.includes("wiki:write")) return false;
  return hasPage ? canEditPages(pageRole, principal) : principal.role !== "viewer";
}

type PageAccess = { role: SpaceRole | null; isPrivate: boolean };

/** The caller's role in the space of a page of their workspace, or null when the page is missing. */
async function pageAccess(db: Database, principal: Principal, pageId: string): Promise<PageAccess | null> {
  const [row] = await db
    .select({ spaceId: page.spaceId })
    .from(page)
    .where(and(eq(page.id, pageId), eq(page.organizationId, principal.organizationId)))
    .limit(1);
  if (!row) return null;
  const access = await spaceRoleFor(db, principal, row.spaceId);
  return access ? { role: access.role, isPrivate: access.space.kind === "personal" } : null;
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
  const role = access?.role ?? null;
  if (pageId && role === null) throw notFound("Page");
  if (!canUploadFile(principal, role, Boolean(pageId))) throw forbidden("You cannot upload files here.");
  if (input.bytes.byteLength > options.maxBytes) {
    throw new UploadRejected(413, `Files can be at most ${Math.floor(options.maxBytes / 1_048_576)} MB.`);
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
  if (!row) throw notFound("File");
  const role = row.pageId ? ((await pageAccess(db, principal, row.pageId))?.role ?? null) : null;
  if (!canReadFile(principal, row, role)) throw notFound("File");
  return row;
}
