/* The share procedures: sessions only, roles, input limits and what leaves the API. */
import type { Auth } from "@octavo/auth";
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { member, organization, user } from "@octavo/db/schema";
import { createRouterClient } from "@orpc/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { ApiContext } from "./context.ts";
import { router } from "./router.ts";

const ORG = "org_share_api";
let handle: DatabaseHandle;

const KEY = {
  referenceId: "u_mara",
  name: "Script",
  metadata: { organizationId: ORG, scopes: ["wiki:read", "wiki:write"] },
};
const auth = {
  api: {
    getSession: async ({ headers }: { headers: Headers }) => {
      const userId = headers.get("x-test-user");
      return userId ? { session: { userId, activeOrganizationId: ORG } } : null;
    },
    verifyApiKey: async ({ body }: { body: { key: string } }) =>
      body.key === "oct_script" ? { valid: true, key: KEY } : { valid: false, key: null },
  },
} as unknown as Auth;

const client = (headers: Record<string, string>) =>
  createRouterClient(router, {
    context: (): ApiContext => ({ db: handle.db, auth, headers: new Headers(headers), meta: {} }),
  });
const as = (userId: string) => client({ "x-test-user": userId });

let pageId = "";

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const now = new Date();
  await handle.db
    .insert(organization)
    .values({ id: ORG, name: "Fernhill", slug: "fernhill", createdAt: now });
  for (const [id, role] of [
    ["u_mara", "owner"],
    ["u_ines", "editor"],
    ["u_theo", "viewer"],
  ] as const) {
    await handle.db.insert(user).values({ id, name: id.slice(2), email: `${id}@example.test` });
    await handle.db
      .insert(member)
      .values({ id: `m_${id}`, organizationId: ORG, userId: id, role, createdAt: now });
  }
  const space = await as("u_mara").space.create({ name: "Support" });
  const page = await as("u_mara").page.create({ spaceId: space.id, title: "Guide", markdown: "Hello" });
  pageId = page.id;
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("share API", () => {
  it("lets an admin switch links on, and nobody else", async () => {
    expect(await as("u_ines").share.get({ id: pageId })).toMatchObject({ enabled: false, blocked: "off" });
    await expect(as("u_ines").workspace.update({ publicLinksEnabled: true })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(as("u_ines").share.create({ id: pageId, days: 7 })).rejects.toMatchObject({
      code: "FORBIDDEN",
      data: { reason: "share.off" },
    });
    await as("u_mara").workspace.update({ publicLinksEnabled: true });
    expect(await as("u_ines").share.get({ id: pageId })).toMatchObject({ enabled: true, blocked: null });
  });

  it("creates, changes, renews and removes a link", async () => {
    const ines = as("u_ines");
    const created = await ines.share.create({ id: pageId, days: 30 });
    expect(created.share).toMatchObject({ status: "active" });
    expect(created.share?.url).toMatch(/\/s\/[0-9A-Za-z]{32}$/);
    const changed = await ines.share.setExpiry({ id: pageId, days: null });
    expect(changed.share).toMatchObject({ url: created.share?.url, expiresAt: null });
    const renewed = await ines.share.renew({ id: pageId });
    expect(renewed.share?.url).not.toBe(created.share?.url);
    expect((await as("u_mara").share.list()).map((s) => s.pageId)).toEqual([pageId]);
    // The list is for ending links, not for collecting them.
    expect(JSON.stringify(await as("u_mara").share.list())).not.toContain(
      renewed.share?.url?.split("/s/")[1],
    );
    await ines.share.remove({ id: pageId });
    expect((await ines.share.get({ id: pageId })).share).toBeNull();
  });

  it("refuses viewers, other durations, credentials and visitors", async () => {
    await expect(as("u_theo").share.create({ id: pageId, days: 7 })).rejects.toMatchObject({
      data: { reason: "share.not_allowed" },
    });
    await expect(as("u_theo").share.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(as("u_ines").share.create({ id: pageId, days: 365 as 7 })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(
      client({ authorization: "Bearer oct_script" }).share.create({ id: pageId, days: 7 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(client({}).share.get({ id: pageId })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
