import type { Auth } from "@octavo/auth";
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { apikey, member, oauthClient, oauthConsent, organization, user } from "@octavo/db/schema";
import { createRouterClient } from "@orpc/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { ApiContext } from "./context.ts";
import { router } from "./router.ts";

const ORG = "org_access";
let handle: DatabaseHandle;
let keySeq = 0;

type Key = { referenceId: string; name: string; metadata: Record<string, unknown> };
const KEYS: Record<string, Key> = {};

const auth = {
  api: {
    getSession: async ({ headers }: { headers: Headers }) => {
      const userId = headers.get("x-test-user");
      return userId ? { session: { userId, activeOrganizationId: ORG } } : null;
    },
    verifyApiKey: async ({ body }: { body: { key: string } }) =>
      KEYS[body.key] ? { valid: true, key: KEYS[body.key] } : { valid: false, key: null },
    // Stores the key like Better Auth would, so listing and updating it works.
    createApiKey: async ({
      body,
    }: {
      body: { userId: string; name: string; metadata: Record<string, unknown> };
    }) => {
      const id = `key_${++keySeq}`;
      const now = new Date();
      await handle.db.insert(apikey).values({
        id,
        name: body.name,
        referenceId: body.userId,
        key: `hash_${id}`,
        metadata: JSON.stringify(body.metadata),
        createdAt: now,
        updatedAt: now,
      });
      KEYS[`oct_${id}`] = { referenceId: body.userId, name: body.name, metadata: body.metadata };
      return { id, key: `oct_${id}`, expiresAt: null };
    },
  },
} as unknown as Auth;

function client(headers: Record<string, string>) {
  return createRouterClient(router, {
    context: (): ApiContext => ({ db: handle.db, auth, headers: new Headers(headers), meta: {} }),
  });
}
const as = (userId: string) => client({ "x-test-user": userId });
const bearer = (key: string) => client({ authorization: `Bearer ${key}` });

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  const now = new Date();
  await db.insert(organization).values({ id: ORG, name: "Fernhill", slug: "fernhill", createdAt: now });
  for (const [id, role] of [
    ["u_mara", "owner"],
    ["u_jonas", "admin"],
    ["u_ines", "editor"],
    ["u_theo", "viewer"],
  ] as const) {
    await db.insert(user).values({ id, name: id.slice(2), email: `${id}@example.test` });
    await db.insert(member).values({ id: `m_${id}`, organizationId: ORG, userId: id, role, createdAt: now });
  }
  await db.insert(oauthClient).values({
    id: "oc_1",
    clientId: "client_claude",
    name: "Claude",
    redirectUris: ["https://claude.ai/cb"],
  });
  await db.insert(oauthConsent).values({
    id: "consent_1",
    clientId: "client_claude",
    userId: "u_ines",
    referenceId: ORG,
    scopes: ["wiki:read", "wiki:write"],
    createdAt: now,
    updatedAt: now,
  });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("groups API", () => {
  it("lets admins manage groups and every member list them", async () => {
    const jonas = as("u_jonas");
    const group = await jonas.groups.create({ name: "People team", memberIds: ["u_ines"] });
    expect(group).toMatchObject({ name: "People team", source: "octavo", externalId: null, memberCount: 1 });
    expect((await jonas.groups.addMember({ id: group.id, userId: "u_theo" })).memberCount).toBe(2);
    expect((await as("u_theo").groups.members({ id: group.id })).map((m) => m.userId).sort()).toEqual([
      "u_ines",
      "u_theo",
    ]);
    expect((await jonas.groups.removeMember({ id: group.id, userId: "u_theo" })).memberCount).toBe(1);
    expect((await jonas.groups.update({ id: group.id, description: "HR" })).description).toBe("HR");
    expect((await as("u_ines").groups.list()).map((g) => g.name)).toEqual(["People team"]);
    // Refusals carry the English API text and, for the web app's translation, a stable reason with details.
    await expect(as("u_ines").groups.create({ name: "Mine" })).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: "Only workspace admins can do this.",
      data: { reason: "access.admin_only" },
    });
    await expect(jonas.groups.create({ name: "people TEAM" })).rejects.toMatchObject({
      code: "CONFLICT",
      message: 'A group named "people TEAM" already exists.',
      data: { reason: "group.name_taken", name: "people TEAM" },
    });
    await expect(jonas.groups.update({ id: "g_missing", name: "x" })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Group not found.",
      data: { reason: "not_found.group" },
    });
  });
});

describe("space access API", () => {
  it("creates spaces with default access, grants people and groups, and reports capabilities", async () => {
    const mara = as("u_mara");
    const ines = as("u_ines");
    const created = await ines.space.create({ name: "People", defaultAccess: "none" });
    // The creator manages it; without default access, AI starts switched off.
    expect(created).toMatchObject({
      access: "manage",
      canManage: true,
      aiAccess: "off",
      visibility: "private",
    });
    const [people] = await mara.groups.list();
    const access = await ines.space.setGrant({
      id: created.id,
      subjectType: "group",
      subjectId: people?.id as string,
      level: "edit",
    });
    expect(access.grants.map((g) => [g.type, g.name, g.level])).toEqual(
      expect.arrayContaining([
        ["group", "People team", "edit"],
        ["user", "ines", "manage"],
      ]),
    );
    expect(access.grants).toHaveLength(2);
    // Legacy role names still work.
    await ines.space.setGrant({ id: created.id, subjectType: "user", subjectId: "u_theo", level: "editor" });
    expect(await as("u_theo").space.get({ idOrSlug: created.id })).toMatchObject({
      access: "comment",
      canComment: true,
      canEdit: false,
    });
    const removed = await ines.space.removeGrant({
      id: created.id,
      subjectType: "user",
      subjectId: "u_theo",
    });
    expect(removed.grants.some((g) => g.id === "u_theo")).toBe(false);
    await expect(as("u_theo").space.get({ idOrSlug: created.id })).rejects.toThrow();

    const updated = await ines.space.updateAccess({
      id: created.id,
      defaultAccess: "read",
      aiAccess: "propose",
    });
    expect(updated).toMatchObject({ defaultAccess: "read", aiAccess: "propose" });
    expect(await as("u_jonas").space.get({ idOrSlug: created.id })).toMatchObject({ access: "read" });
    // Only space managers see or change access, and never from an API key.
    await expect(as("u_jonas").space.access({ id: created.id })).rejects.toThrow();
  });

  it("keeps the first API version's visibility and members working", async () => {
    const mara = as("u_mara");
    const legacy = await mara.space.create({ name: "Vault", visibility: "private" });
    expect(legacy).toMatchObject({ defaultAccess: "none", aiAccess: "off" });
    await mara.space.setMember({ id: legacy.id, userId: "u_ines", role: "viewer" });
    expect(await mara.space.members({ id: legacy.id })).toEqual(
      expect.arrayContaining([expect.objectContaining({ userId: "u_ines", role: "viewer", level: "read" })]),
    );
  });
});

describe("page restrictions API", () => {
  it("reads and replaces restrictions; the caller is added and hidden pages disappear", async () => {
    const mara = as("u_mara");
    const space = await mara.space.create({ name: "Handbook" });
    const parent = await mara.page.create({ spaceId: space.id, title: "Pay", markdown: "x" });
    const child = await mara.page.create({
      spaceId: space.id,
      title: "Bands",
      markdown: "y",
      parentId: parent.id,
    });
    const [people] = await mara.groups.list();
    const set = await mara.page.setRestrictions({
      id: parent.id,
      view: [{ type: "group", id: people?.id as string }],
      edit: [],
    });
    expect(set.view.map((s) => s.id)).toEqual(expect.arrayContaining([people?.id, "u_mara"]));
    expect(set.view).toHaveLength(2);
    expect(set.canChange).toBe(true);
    const inherited = await as("u_ines").page.restrictions({ id: child.id });
    expect(inherited).toMatchObject({ view: [], edit: [], canChange: false });
    expect(inherited.inherited.map((i) => i.pageId)).toEqual([parent.id]);
    expect((await as("u_ines").page.get({ id: child.id })).breadcrumb).toEqual([
      { id: parent.id, title: "Pay", hidden: false },
    ]);
    await expect(as("u_theo").page.get({ id: child.id })).rejects.toThrow();
    const tree = await as("u_mara").page.tree({ spaceId: space.id });
    expect(tree.find((p) => p.id === parent.id)?.restricted).toBe(true);
  });
});

describe("credential space limits", () => {
  it("creates and narrows API keys to some spaces", async () => {
    const mara = as("u_mara");
    const spaces = await mara.space.list();
    const handbook = spaces.find((s) => s.name === "Handbook");
    const created = await mara.integration.apiKeys.create({
      name: "Bot",
      scopes: ["wiki:read"],
      expiresInDays: null,
      spaceIds: [handbook?.id as string],
    });
    expect(created.spaceIds).toEqual([handbook?.id]);
    const listed = (await bearer(created.key).space.list()).map((s) => s.id);
    expect(listed).toEqual([handbook?.id]);
    const updated = await mara.integration.apiKeys.update({ id: created.id, spaceIds: null });
    expect(updated.spaceIds).toBeNull();
    // Someone else's key, or a space the person cannot read, is refused.
    const board = await mara.space.create({ name: "Board", defaultAccess: "none" });
    await expect(as("u_jonas").integration.apiKeys.update({ id: created.id, name: "x" })).rejects.toThrow();
    await expect(
      as("u_ines").integration.apiKeys.create({
        name: "Mine",
        scopes: ["wiki:read"],
        expiresInDays: null,
        spaceIds: [board.id],
      }),
    ).rejects.toThrow();
  });

  it("limits an OAuth connection to some spaces", async () => {
    const ines = as("u_ines");
    const [handbook] = (await ines.space.list()).filter((s) => s.name === "Handbook");
    const result = await ines.integration.setConnectionSpaces({
      clientId: "client_claude",
      userId: "u_ines",
      spaceIds: [handbook?.id as string],
    });
    expect(result.spaceIds).toEqual([handbook?.id]);
    const [connection] = await ines.integration.connections();
    expect(connection?.spaceIds).toEqual([handbook?.id]);
    await expect(
      as("u_theo").integration.setConnectionSpaces({
        clientId: "client_claude",
        userId: "u_ines",
        spaceIds: null,
      }),
    ).rejects.toThrow();
  });
});
