import type { Auth } from "@octavo/auth";
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { auditLog, member, organization, user, workspaceSettings } from "@octavo/db/schema";
import { createRouterClient } from "@orpc/server";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { ApiContext } from "./context.ts";
import { openApiHandler } from "./handlers.ts";
import { router } from "./router.ts";

const ORG = "org_task_api";
let handle: DatabaseHandle;
const auth = {
  api: {
    getSession: async ({ headers }: { headers: Headers }) => {
      const userId = headers.get("x-test-user");
      return userId ? { session: { userId, activeOrganizationId: ORG } } : null;
    },
    verifyApiKey: async ({ body }: { body: { key: string } }) => ({
      valid: true,
      key: {
        referenceId: "u_ines",
        name: "Script",
        metadata: {
          organizationId: ORG,
          scopes: body.key.endsWith("notes") ? ["wiki:read", "notes"] : ["wiki:read"],
        },
      },
    }),
  },
} as unknown as Auth;
const context = (headers: Record<string, string>): ApiContext => ({
  db: handle.db,
  auth,
  headers: new Headers(headers),
  meta: {},
});
const client = (headers: Record<string, string>) =>
  createRouterClient(router, { context: () => context(headers) });
const as = (userId: string) => client({ "x-test-user": userId });

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  const createdAt = new Date();
  await db.insert(organization).values({ id: ORG, name: "Fernhill", slug: "fernhill", createdAt });
  await db.insert(workspaceSettings).values({ organizationId: ORG });
  for (const [id, role] of [
    ["u_mara", "owner"],
    ["u_ines", "editor"],
    ["u_theo", "viewer"],
  ] as const) {
    await db.insert(user).values({ id, name: id.slice(2), email: `${id}@example.test` });
    await db.insert(member).values({ id: `m_${id}`, organizationId: ORG, userId: id, role, createdAt });
  }
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("tasks API", () => {
  it("lists, counts and ticks", async () => {
    const mara = as("u_mara");
    const space = await mara.space.create({ name: "Team", defaultAccess: "read" });
    const page = await mara.page.create({
      spaceId: space.id,
      title: "Move",
      markdown:
        "- [ ] Pack [@theo](/people/u_theo) [d](/date/2027-01-15)\n- [ ] Lift [@ines](/people/u_ines)",
    });
    const theo = as("u_theo");
    expect(await theo.tasks.count()).toEqual({ open: 1 });
    const [task] = await theo.tasks.list();
    expect(task).toMatchObject({ text: "Pack", dueOn: "2027-01-15", canTick: true, pageTitle: "Move" });
    await expect(
      theo.tasks.setDone({ pageId: page.id, index: 1, text: "Lift", done: true }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", data: { reason: "task.not_allowed" } });
    await expect(
      mara.tasks.setDone({ pageId: page.id, index: 1, text: "Other", done: true }),
    ).rejects.toMatchObject({ code: "CONFLICT", data: { reason: "task.changed" } });

    // The same through REST.
    const url = `http://x/api/v1/pages/${page.id}/tasks/0`;
    const { response } = await openApiHandler.handle(
      new Request(url, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Pack", done: true }),
      }),
      { prefix: "/api/v1", context: context({ "x-test-user": "u_theo" }) },
    );
    expect(response?.status).toBe(200);
    expect(await theo.tasks.count()).toEqual({ open: 0 });
    expect((await theo.tasks.list({ scope: "mine", done: true, limit: 5 })).map((t) => t.text)).toEqual([
      "Pack",
    ]);
    const people = await mara.tasks.people({ pageId: page.id });
    expect(people).toEqual(["ines", "mara", "theo"].map((name) => ({ id: `u_${name}`, name, image: null })));
  });

  it("records private tasks an API key read, and refuses its writes", async () => {
    const ines = as("u_ines");
    const note = await ines.notes.create({ title: "Mine", markdown: "- [ ] Call [d](/date/2027-01-02)" });
    const all = await client({ authorization: "Bearer oct_notes" }).tasks.list();
    expect(all.map((t) => t.text)).toEqual(["Call", "Lift"]);
    const rows = await handle.db.select().from(auditLog).where(eq(auditLog.action, "ai.list_tasks"));
    expect(rows.map((r) => r.metadata)).toMatchObject([{ private: true, privateCount: 1, resultCount: 2 }]);
    const wiki = client({ authorization: "Bearer oct_wiki" });
    expect((await wiki.tasks.list()).map((t) => t.text)).toEqual(["Lift"]);
    await expect(wiki.tasks.people({ pageId: note.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const lift = (await wiki.tasks.list())[0];
    await expect(
      wiki.tasks.setDone({ pageId: lift?.pageId as string, index: 1, text: "Lift", done: true }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("keeps notification settings to the person in the browser", async () => {
    const ines = as("u_ines");
    expect(await ines.me.notifications()).toEqual({ emailNotices: true });
    await ines.me.setNotifications({ emailNotices: false });
    expect(await ines.me.notifications()).toEqual({ emailNotices: false });
    expect(await as("u_theo").me.notifications()).toEqual({ emailNotices: true });
    await expect(client({ authorization: "Bearer oct_wiki" }).me.notifications()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});
