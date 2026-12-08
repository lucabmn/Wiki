import { createHash, randomBytes } from "node:crypto";
import { isEntraIssuer } from "@octavo/auth/sso";
import type { Database } from "@octavo/db";
import { account, avatar, type AvatarSource, organization, ssoProvider, user } from "@octavo/db/schema";
import { desc, eq } from "drizzle-orm";
import sharp from "sharp";
import { assert, canManageWorkspace } from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { notFound } from "./errors.ts";
import type { StorageDriver } from "./files/storage.ts";
import { sniffUpload, UploadRejected } from "./files/validate.ts";
import type { Principal } from "./principal.ts";

export type AvatarRecord = typeof avatar.$inferSelect;

export const AVATAR_MAX_BYTES = 5 * 1_048_576;
/** Stored edge length; the largest place a picture is shown is 56 px (112 on dense screens). */
const AVATAR_SIZE = 256;

export const avatarUrl = (id: string) => `/api/avatars/${id}`;

type Owner = { userId: string } | { organizationId: string };

/**
 * A square WebP without metadata. People are cropped to fill the square; a workspace logo is fitted inside it
 * on a transparent ground, so wide logos are not cut.
 */
export async function renderAvatar(bytes: Uint8Array, name: string, fit: "cover" | "contain") {
  if (bytes.byteLength > AVATAR_MAX_BYTES) {
    const maxMb = Math.floor(AVATAR_MAX_BYTES / 1_048_576);
    throw new UploadRejected(413, `Pictures can be at most ${maxMb} MB.`, {
      reason: "upload.too_large",
      maxMb,
    });
  }
  const sniffed = await sniffUpload(bytes, name);
  // Raster images only: an SVG would have to be rendered on the server.
  if (sniffed.kind !== "image") {
    throw new UploadRejected(415, "Upload a PNG, JPEG, WebP, GIF or AVIF image.", {
      reason: "upload.not_an_image",
    });
  }
  try {
    const out = await sharp(bytes, { limitInputPixels: 268_402_689 })
      .rotate()
      .resize(AVATAR_SIZE, AVATAR_SIZE, { fit, background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality: 88 })
      .toBuffer();
    return new Uint8Array(out);
  } catch {
    throw new UploadRejected(415, "This image could not be read. It may be damaged.", {
      reason: "upload.image_damaged",
    });
  }
}

const ownerFilter = (owner: Owner) =>
  "userId" in owner ? eq(avatar.userId, owner.userId) : eq(avatar.organizationId, owner.organizationId);

async function currentAvatar(db: Database, owner: Owner): Promise<AvatarRecord | undefined> {
  const [row] = await db.select().from(avatar).where(ownerFilter(owner)).limit(1);
  return row;
}

/** Points `user.image` or `organization.logo` at the picture (or at nothing). */
async function setImageColumn(db: Pick<Database, "update">, owner: Owner, url: string | null) {
  if ("userId" in owner) await db.update(user).set({ image: url }).where(eq(user.id, owner.userId));
  else await db.update(organization).set({ logo: url }).where(eq(organization.id, owner.organizationId));
}

/** Stores already rendered bytes as the owner's picture and removes the one it replaces. */
async function storeAvatar(
  db: Database,
  storage: StorageDriver,
  owner: Owner,
  bytes: Uint8Array,
  source: AvatarSource,
): Promise<string> {
  const storageKey = `avatars/${randomBytes(18).toString("base64url")}.webp`;
  await storage.put(storageKey, bytes, "image/webp");
  const previous = await currentAvatar(db, owner);
  const id = await db.transaction(async (txn) => {
    await txn.delete(avatar).where(ownerFilter(owner));
    const [row] = await txn
      .insert(avatar)
      .values({
        ...owner,
        source,
        storageKey,
        mimeType: "image/webp",
        size: bytes.byteLength,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      })
      .returning({ id: avatar.id });
    if (!row) throw new Error("Avatar insert returned no row");
    await setImageColumn(txn, owner, avatarUrl(row.id));
    return row.id;
  });
  // The row is gone either way; a blob left behind is only wasted space.
  if (previous) await storage.delete(previous.storageKey).catch(() => undefined);
  return avatarUrl(id);
}

/** Removes the owner's picture. True when there was one (an image set by other means is cleared too). */
async function clearAvatar(db: Database, storage: StorageDriver, owner: Owner): Promise<boolean> {
  const previous = await currentAvatar(db, owner);
  await db.transaction(async (txn) => {
    await txn.delete(avatar).where(ownerFilter(owner));
    await setImageColumn(txn, owner, null);
  });
  if (previous) await storage.delete(previous.storageKey).catch(() => undefined);
  return Boolean(previous);
}

export type AvatarUpload = { name: string; bytes: Uint8Array };

/** A person's own picture. It wins over the Microsoft 365 photo until they remove it. */
export async function setUserAvatar(
  db: Database,
  storage: StorageDriver,
  userId: string,
  input: AvatarUpload,
): Promise<string> {
  const bytes = await renderAvatar(input.bytes, input.name, "cover");
  return storeAvatar(db, storage, { userId }, bytes, "upload");
}

export async function removeUserAvatar(db: Database, storage: StorageDriver, userId: string): Promise<void> {
  await clearAvatar(db, storage, { userId });
}

export async function setWorkspaceLogo(
  db: Database,
  storage: StorageDriver,
  principal: Principal,
  input: AvatarUpload,
  meta?: RequestMeta,
): Promise<string> {
  assert(canManageWorkspace(principal), "access.admin_only", "Only workspace admins can change the picture.");
  const bytes = await renderAvatar(input.bytes, input.name, "contain");
  const url = await storeAvatar(db, storage, { organizationId: principal.organizationId }, bytes, "upload");
  await appendAudit(db, principal, { action: "workspace.logo_update" }, meta);
  return url;
}

export async function removeWorkspaceLogo(
  db: Database,
  storage: StorageDriver,
  principal: Principal,
  meta?: RequestMeta,
): Promise<void> {
  assert(canManageWorkspace(principal), "access.admin_only", "Only workspace admins can change the picture.");
  await clearAvatar(db, storage, { organizationId: principal.organizationId });
  await appendAudit(db, principal, { action: "workspace.logo_remove" }, meta);
}

/** The row behind `/api/avatars/:id`. Ids are random; every signed-in person may load a picture. */
export async function getAvatar(db: Database, id: string): Promise<AvatarRecord> {
  const [row] = await db.select().from(avatar).where(eq(avatar.id, id)).limit(1);
  if (!row) throw notFound("file");
  return row;
}

// ---------------------------------------------------------------------------
// Microsoft 365
// ---------------------------------------------------------------------------

/** Accounts signed in through Microsoft: the built-in Entra sign-in or a workspace's Entra SSO provider. */
async function microsoftAccounts(db: Database, userId: string) {
  const rows = await db
    .select({
      id: account.id,
      providerId: account.providerId,
      accessToken: account.accessToken,
      expiresAt: account.accessTokenExpiresAt,
      issuer: ssoProvider.issuer,
    })
    .from(account)
    .leftJoin(ssoProvider, eq(ssoProvider.providerId, account.providerId))
    .where(eq(account.userId, userId))
    .orderBy(desc(account.updatedAt));
  return rows.filter((row) => row.providerId === "microsoft" || (row.issuer && isEntraIssuer(row.issuer)));
}

/**
 * The account row of the built-in Microsoft sign-in, whose token Better Auth can renew. Accounts of a
 * workspace's SSO provider have no renewal: their token is only good right after sign-in.
 */
export async function microsoftAccountId(db: Database, userId: string): Promise<string | undefined> {
  return (await microsoftAccounts(db, userId)).find((row) => row.providerId === "microsoft")?.id;
}

/** What the profile screen needs: where the current picture is from, and whether Microsoft can supply one. */
export async function avatarState(db: Database, userId: string) {
  const [current, accounts] = await Promise.all([
    currentAvatar(db, { userId }),
    microsoftAccounts(db, userId),
  ]);
  return { source: current?.source ?? null, microsoftLinked: accounts.length > 0 };
}

const GRAPH_PHOTO = "https://graph.microsoft.com/v1.0/me/photos/240x240/$value";

/** The profile photo bytes, "none" when the person has no photo, or null when Graph did not answer usefully. */
async function fetchMicrosoftPhoto(
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<Uint8Array | "none" | null> {
  try {
    const res = await fetchImpl(GRAPH_PHOTO, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 404) return "none";
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    return bytes.byteLength > 0 && bytes.byteLength <= AVATAR_MAX_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * Takes the person's picture from their Microsoft 365 profile, unless they uploaded their own. Runs after a
 * Microsoft sign-in (the access token is fresh then) and must never fail it: every problem means "no change".
 * Returns the new `user.image` when it changed, otherwise undefined.
 */
export async function syncMicrosoftPhoto(
  db: Database,
  storage: StorageDriver,
  userId: string,
  options: { accessToken?: string | null; fetchImpl?: typeof fetch } = {},
): Promise<{ image: string | null } | undefined> {
  try {
    const current = await currentAvatar(db, { userId });
    if (current?.source === "upload") return undefined;
    const soon = Date.now() + 30_000;
    const token =
      options.accessToken ??
      (await microsoftAccounts(db, userId)).find(
        (row) => row.accessToken && (!row.expiresAt || row.expiresAt.getTime() > soon),
      )?.accessToken;
    if (!token) return undefined;
    const photo = await fetchMicrosoftPhoto(token, options.fetchImpl ?? fetch);
    if (photo === null) return undefined;
    if (photo === "none") {
      // The photo was removed in Microsoft 365: ours goes too.
      if (!current) return undefined;
      await clearAvatar(db, storage, { userId });
      return { image: null };
    }
    const bytes = await renderAvatar(photo, "photo.jpg", "cover");
    if (current?.sha256 === createHash("sha256").update(bytes).digest("hex")) return undefined;
    return { image: await storeAvatar(db, storage, { userId }, bytes, "microsoft") };
  } catch (error) {
    console.warn("[avatars] Microsoft photo not synced:", error instanceof Error ? error.message : error);
    return undefined;
  }
}
