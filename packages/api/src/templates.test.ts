import type { Auth } from "@octavo/auth";
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { auditLog, member, organization, space, user, workspaceSettings } from "@octavo/db/schema";
import { createRouterClient } from "@orpc/server";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { ApiContext } from "./context.ts";
import { router } from "./router.ts";

const ORG = "org_a";
const OTHER = "org_b";
let handle: DatabaseHandle;
let keyScopes = ["wiki:read", "wiki:write"];

const auth = {
  api: {
    getSession: async ({ headers }: { headers: Headers }) => {
      const userId = headers.get("x-test-user");
      return userId ? { session: { userId, activeOrganizationId: userId === "u_eve" ? OTHER : ORG } } : null;
    },
    verifyApiKey: async () => ({
      valid: true,
      key: {
        referenceId: "u_mara",
        name: "Key",
        metadata: { organizationId: ORG, scopes: keyScopes },
      },
    }),
  },
} as unknown as Auth;

const client = (headers: Record<string, string>) =>
  createRouterClient(router, {
    context: (): ApiContext => ({ db: handle.db, auth, headers: new Headers(headers), meta: {} }),
  });
const as = (userId: string) => client({ "x-test-user": userId });
const key = () => client({ authorization: "Bearer oct_x" });
const setReview = (aiWriteReview: boolean) =>
  handle.db.update(workspaceSettings).set({ aiWriteReview }).where(eq(workspaceSettings.organizationId, ORG));

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  const createdAt = new Date();
  for (const id of [ORG, OTHER]) await db.insert(organization).values({ id, name: id, slug: id, createdAt });
  for (const [id, role, organizationId] of [
    ["u_mara", "owner", ORG],
    ["u_ines", "editor", ORG],
    ["u_theo", "viewer", ORG],
    ["u_eve", "owner", OTHER],
  ] as const) {
    await db.insert(user).values({ id, name: id, email: `${id}@example.test` });
    await db.insert(member).values({ id: `m_${id}`, organizationId, userId: id, role, createdAt });
  }
  await db.insert(workspaceSettings).values({ organizationId: ORG, aiWriteEnabled: true });
  await db.insert(space).values({ id: "s_wiki", organizationId: ORG, name: "Handbook", slug: "handbook" });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("templates API", () => {
  it("saves, offers, uses and deletes templates", async () => {
    const page = await as("u_ines").page.create({
      spaceId: "s_wiki",
      title: "Weekly",
      markdown: "- [x] Send agenda",
    });
    const template = await as("u_ines").templates.create({
      pageId: page.id,
      name: "Weekly",
      spaceId: "s_wiki",
    });
    await expect(
      as("u_ines").templates.create({ pageId: page.id, name: "Weekly", spaceId: null }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", data: { reason: "access.admin_only" } });
    expect(await as("u_theo").templates.list()).toMatchObject([{ id: template.id, canManage: false }]);
    expect(await as("u_eve").templates.list()).toEqual([]);
    await expect(as("u_eve").templates.get({ id: template.id })).rejects.toMatchObject({ code: "NOT_FOUND" });

    const made = await as("u_ines").templates.createPage({
      id: template.id,
      spaceId: "s_wiki",
      title: "Week 3",
    });
    expect(made).toMatchObject({ title: "Week 3" });
    expect(made.contentMarkdown).toContain("[ ] Send agenda");
    await expect(
      as("u_theo").templates.createPage({ id: template.id, spaceId: "s_wiki" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Keys follow the approval rule of every other write.
    await expect(key().templates.rename({ id: template.id, name: "Mine" })).rejects.toMatchObject({
      data: { reason: "reviewRequired" },
    });
    await expect(key().templates.createPage({ id: template.id, spaceId: "s_wiki" })).rejects.toMatchObject({
      data: { reason: "reviewRequired" },
    });
    await setReview(false);
    expect(await key().templates.rename({ id: template.id, name: "Weekly sync" })).toMatchObject({
      name: "Weekly sync",
    });
    await expect(
      key().templates.create({ pageId: page.id, name: "All", spaceId: null }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await setReview(true);
    await as("u_ines").templates.delete({ id: template.id });
    expect(await as("u_mara").templates.list()).toEqual([]);
  });

  it("duplicates pages, and logs an AI client's copy of a private note", async () => {
    const page = await as("u_ines").page.create({ spaceId: "s_wiki", title: "Plan" });
    const { page: copy, count } = await as("u_ines").page.duplicate({ id: page.id, title: "Plan (Kopie)" });
    expect({ title: copy.title, count }).toEqual({ title: "Plan (Kopie)", count: 1 });
    await expect(as("u_theo").page.duplicate({ id: page.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(as("u_eve").page.duplicate({ id: page.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(key().page.duplicate({ id: page.id })).rejects.toMatchObject({
      data: { reason: "reviewRequired" },
    });

    keyScopes = ["wiki:read", "wiki:write", "notes"];
    const { id: spaceId } = await as("u_mara").notes.space();
    const note = await as("u_mara").page.create({ spaceId, title: "Secret plan" });
    await key()
      .page.duplicate({ id: note.id })
      .catch(() => undefined);
    const rows = await handle.db.select().from(auditLog).where(eq(auditLog.action, "ai.page_create"));
    expect(rows).toMatchObject([{ targetId: null, metadata: { private: true, via: "rest" } }]);
    keyScopes = ["wiki:read", "wiki:write"];
  });
});

describe("read confirmations API", () => {
  it("asks, confirms in the browser only, and shows progress to editors", async () => {
    const page = await as("u_ines").page.create({ spaceId: "s_wiki", title: "Policy" });
    const pageId = page.id;
    const everyone = { pageId, everyone: true, dueOn: "2027-02-01" };
    await expect(as("u_theo").readRequests.ask(everyone)).rejects.toMatchObject({
      data: { reason: "read_request.not_allowed" },
    });
    await expect(as("u_eve").readRequests.ask(everyone)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(as("u_ines").readRequests.ask({ pageId, dueOn: "2027-02-30" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(await as("u_ines").readRequests.ask(everyone)).toEqual({ asked: 2, cannotRead: [] });

    expect(await as("u_theo").readRequests.mine()).toMatchObject({
      total: 1,
      items: [{ pageId, dueOn: "2027-02-01" }],
    });
    await expect(key().readRequests.confirm({ pageId, version: page.version })).rejects.toMatchObject({
      data: { reason: "api.browser_only" },
    });
    await as("u_theo").readRequests.confirm({ pageId, version: page.version });
    expect(await as("u_theo").readRequests.page({ pageId })).toMatchObject({ canAsk: false, progress: null });
    expect(await as("u_ines").readRequests.page({ pageId })).toMatchObject({
      mine: null,
      progress: { confirmed: 1, total: 2 },
    });
    await expect(as("u_theo").readRequests.people({ pageId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(as("u_ines").readRequests.remind({ pageId })).rejects.toMatchObject({ code: "CONFLICT" });
    await as("u_ines").readRequests.remove({ pageId });
    expect(await as("u_mara").readRequests.mine()).toEqual({ items: [], total: 0 });
  });
});
