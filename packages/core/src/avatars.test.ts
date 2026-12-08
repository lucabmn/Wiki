import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { account, auditLog, avatar, member, organization, user } from "@octavo/db/schema";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import {
  avatarState,
  getAvatar,
  removeUserAvatar,
  removeWorkspaceLogo,
  setUserAvatar,
  setWorkspaceLogo,
  syncMicrosoftPhoto,
} from "./avatars.ts";
import type { StorageDriver } from "./files/storage.ts";
import { UploadRejected } from "./files/validate.ts";
import { ALL_SCOPES, type Principal, type WorkspaceRole } from "./principal.ts";
import {
  canCreateWorkspace,
  createAnotherWorkspace,
  getWorkspace,
  MAX_OWNED_WORKSPACES,
} from "./workspace.ts";

let handle: DatabaseHandle;
const ORG = "org_a";
const who = (id: string, role: WorkspaceRole): Principal => ({
  userId: id,
  organizationId: ORG,
  role,
  via: "session",
  scopes: ALL_SCOPES,
  actorLabel: id,
});
const owner = who("u_owner", "owner");
const editor = who("u_editor", "editor");

const blobs = new Map<string, Uint8Array>();
const storage: StorageDriver = {
  kind: "fs",
  async put(key, body) {
    blobs.set(key, body);
  },
  async get(key) {
    const body = blobs.get(key);
    return body ? new Blob([body.slice()]).stream() : null;
  },
  async delete(key) {
    blobs.delete(key);
  },
};

const picture = (width: number, height: number, color: string) =>
  sharp({ create: { width, height, channels: 3, background: color } })
    .png()
    .toBuffer()
    .then((buffer) => new Uint8Array(buffer));

const imageOf = async (userId: string) =>
  (await handle.db.select({ image: user.image }).from(user).where(eq(user.id, userId)))[0]?.image;

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  await db.insert(organization).values({ id: ORG, name: "A", slug: "a", createdAt: new Date() });
  for (const p of [owner, editor]) {
    await db.insert(user).values({ id: p.userId, name: p.userId, email: `${p.userId}@example.test` });
    await db
      .insert(member)
      .values({
        id: `m_${p.userId}`,
        organizationId: ORG,
        userId: p.userId,
        role: p.role,
        createdAt: new Date(),
      });
  }
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("pictures", () => {
  it("stores a person's upload as a square WebP and replaces the previous one", async () => {
    const { db } = handle;
    const first = await setUserAvatar(db, storage, editor.userId, {
      name: "me.png",
      bytes: await picture(600, 300, "#cc3311"),
    });
    expect(await imageOf(editor.userId)).toBe(first);
    const row = await getAvatar(db, first.split("/").pop() ?? "");
    const meta = await sharp(blobs.get(row.storageKey)).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["webp", 256, 256]);

    const second = await setUserAvatar(db, storage, editor.userId, {
      name: "me.png",
      bytes: await picture(300, 300, "#1133cc"),
    });
    expect(second).not.toBe(first);
    expect(blobs.has(row.storageKey)).toBe(false);
    expect(await db.select().from(avatar).where(eq(avatar.userId, editor.userId))).toHaveLength(1);

    await removeUserAvatar(db, storage, editor.userId);
    expect(await imageOf(editor.userId)).toBeNull();
    expect(blobs.size).toBe(0);
  });

  it("refuses files that are not raster images", async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    const refused = await setUserAvatar(handle.db, storage, editor.userId, {
      name: "x.svg",
      bytes: svg,
    }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(UploadRejected);
    expect((refused as UploadRejected).rejection?.reason).toBe("upload.not_an_image");
  });

  it("lets only admins change the workspace picture, and audits it", async () => {
    const { db } = handle;
    const input = { name: "logo.png", bytes: await picture(400, 100, "#22aa55") };
    await expect(setWorkspaceLogo(db, storage, editor, input)).rejects.toMatchObject({
      reason: "access.admin_only",
    });
    const url = await setWorkspaceLogo(db, storage, owner, input);
    expect((await getWorkspace(db, owner)).logo).toBe(url);
    // A wide logo is fitted, not cropped: the corners stay transparent.
    const row = await getAvatar(db, url.split("/").pop() ?? "");
    const { data } = await sharp(blobs.get(row.storageKey))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(data[3]).toBe(0);

    await removeWorkspaceLogo(db, storage, owner);
    expect((await getWorkspace(db, owner)).logo).toBeNull();
    const actions = (await db.select({ action: auditLog.action }).from(auditLog)).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(["workspace.logo_update", "workspace.logo_remove"]));
  });
});

describe("Microsoft 365 photo", () => {
  const graph = (photo: Uint8Array | null, seen: string[] = []) =>
    (async (_url: unknown, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get("authorization") ?? "");
      return photo ? new Response(photo.slice()) : new Response(null, { status: 404 });
    }) as typeof fetch;

  it("is taken over after a Microsoft sign-in, never over an upload, and follows its removal", async () => {
    const { db } = handle;
    const userId = owner.userId;
    // Without a Microsoft account there is nothing to ask.
    expect(await syncMicrosoftPhoto(db, storage, userId, { fetchImpl: graph(null) })).toBeUndefined();
    await db.insert(account).values({
      id: "acc_ms",
      accountId: "ms-1",
      providerId: "microsoft",
      userId,
      accessToken: "token-1",
      accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const photo = await picture(240, 240, "#888888");
    const seen: string[] = [];
    const synced = await syncMicrosoftPhoto(db, storage, userId, { fetchImpl: graph(photo, seen) });
    expect(seen).toEqual(["Bearer token-1"]);
    expect(synced?.image).toBe(await imageOf(userId));
    expect(await avatarState(db, userId)).toEqual({ source: "microsoft", microsoftLinked: true });
    // The same photo again changes nothing.
    expect(await syncMicrosoftPhoto(db, storage, userId, { fetchImpl: graph(photo) })).toBeUndefined();

    const own = await setUserAvatar(db, storage, userId, {
      name: "me.png",
      bytes: await picture(50, 50, "#000"),
    });
    expect(await syncMicrosoftPhoto(db, storage, userId, { fetchImpl: graph(photo) })).toBeUndefined();
    expect(await imageOf(userId)).toBe(own);

    await removeUserAvatar(db, storage, userId);
    expect((await syncMicrosoftPhoto(db, storage, userId, { fetchImpl: graph(photo) }))?.image).toBeTruthy();
    // Removed in Microsoft 365: removed here.
    expect(await syncMicrosoftPhoto(db, storage, userId, { fetchImpl: graph(null) })).toEqual({
      image: null,
    });
    expect(await imageOf(userId)).toBeNull();
  });

  it("does not use an expired token or fail on a broken answer", async () => {
    const { db } = handle;
    await db
      .update(account)
      .set({ accessTokenExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(account.id, "acc_ms"));
    const seen: string[] = [];
    expect(
      await syncMicrosoftPhoto(db, storage, owner.userId, {
        fetchImpl: graph(await picture(10, 10, "#fff"), seen),
      }),
    ).toBeUndefined();
    expect(seen).toEqual([]);
    const garbage = new TextEncoder().encode("not an image");
    expect(
      await syncMicrosoftPhoto(db, storage, owner.userId, { accessToken: "t", fetchImpl: graph(garbage) }),
    ).toBeUndefined();
  });
});

describe("further workspaces", () => {
  it("are for owners and admins on a self-hosted instance, for everyone in the cloud", () => {
    expect(canCreateWorkspace(owner, "self-hosted")).toBe(true);
    expect(canCreateWorkspace(editor, "self-hosted")).toBe(false);
    expect(canCreateWorkspace(editor, "cloud")).toBe(true);
    expect(canCreateWorkspace({ ...owner, via: "api_key" }, "cloud")).toBe(false);
  });

  it("make the caller the owner, with an audit entry in the new workspace, up to a limit", async () => {
    const { db } = handle;
    await expect(createAnotherWorkspace(db, editor, { name: "Mine" })).rejects.toMatchObject({
      reason: "workspace.create_not_allowed",
    });
    const created = await createAnotherWorkspace(db, owner, { name: "Second" });
    expect(created.name).toBe("Second");
    const [membership] = await db.select().from(member).where(eq(member.organizationId, created.id));
    expect([membership?.userId, membership?.role]).toEqual([owner.userId, "owner"]);
    const [entry] = await db.select().from(auditLog).where(eq(auditLog.organizationId, created.id));
    expect(entry?.action).toBe("workspace.create");

    for (let n = 2; n < MAX_OWNED_WORKSPACES; n++) await createAnotherWorkspace(db, owner, { name: `W${n}` });
    await expect(createAnotherWorkspace(db, owner, { name: "Too many" })).rejects.toMatchObject({
      reason: "workspace.too_many",
    });
  });
});
