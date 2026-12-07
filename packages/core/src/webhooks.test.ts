import { createHmac } from "node:crypto";
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import {
  changeEvent,
  job,
  member,
  organization,
  space,
  user,
  webhook,
  webhookDelivery,
} from "@octavo/db/schema";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { listChanges } from "./changes.ts";
import { runDueJobs } from "./jobs/queue.ts";
import { createPage, movePage, trashPage } from "./pages.ts";
import { ALL_SCOPES, type Principal } from "./principal.ts";
import { createSpace, setSpaceMember } from "./spaces.ts";
import {
  createWebhook,
  DISABLE_AFTER_FAILURES,
  rotateWebhookSecret,
  sendTestEvent,
  setDeliverOptions,
  signatureHeader,
  updateWebhook,
} from "./webhooks.ts";

let handle: DatabaseHandle;
const ORG = "org_hooks";
const mara: Principal = {
  userId: "u_mara",
  organizationId: ORG,
  role: "owner",
  via: "session",
  scopes: ALL_SCOPES,
  actorLabel: "Mara",
};
const ines: Principal = { ...mara, userId: "u_ines", role: "editor", actorLabel: "Ines" };
const publicDns = async () => ["93.184.216.34"];

type Sent = { url: string; headers: Headers; body: string };
let sent: Sent[] = [];
let status = 200;
const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
  sent.push({ url: url as string, headers: new Headers(init?.headers), body: init?.body as string });
  return new Response("ok", { status });
}) as typeof fetch;

const verify = (secret: string, s: Sent) => {
  const [t, v1] = (s.headers.get("octavo-signature") ?? "").split(",").map((p) => p.split("=")[1]);
  return v1 === createHmac("sha256", secret).update(`${t}.${s.body}`).digest("hex");
};

/** Makes waiting retries due now. */
const fastForward = () => handle.db.update(job).set({ runAt: sql`now() - interval '1 second'` });

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  for (const p of [mara, ines]) {
    await db.insert(user).values({ id: p.userId, name: p.actorLabel, email: `${p.userId}@example.test` });
  }
  await db.insert(organization).values({ id: ORG, name: "Hooks", slug: "hooks", createdAt: new Date() });
  await db.insert(member).values([
    { id: "m1", organizationId: ORG, userId: "u_mara", role: "owner", createdAt: new Date() },
    { id: "m2", organizationId: ORG, userId: "u_ines", role: "editor", createdAt: new Date() },
  ]);
  await db.insert(space).values([
    { id: "s_a", organizationId: ORG, name: "A", slug: "a" },
    { id: "s_b", organizationId: ORG, name: "B", slug: "b" },
    { id: "s_me", organizationId: ORG, name: "Mara", slug: "mara", kind: "personal", ownerId: "u_mara" },
  ]);
  setDeliverOptions({ fetch: fakeFetch, resolve: publicDns });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

beforeEach(async () => {
  sent = [];
  status = 200;
  await handle.db.delete(webhook);
  await handle.db.delete(job);
});

describe("change events", () => {
  it("records shared changes only, with every affected page", async () => {
    const { db } = handle;
    const before = (await listChanges(db, mara, {})).cursor;
    await createPage(db, mara, { spaceId: "s_me", title: "Private", markdown: "x" });
    const parent = await createPage(db, mara, { spaceId: "s_a", title: "Parent", markdown: "x" });
    const child = await createPage(db, mara, {
      spaceId: "s_a",
      parentId: parent.id,
      title: "Child",
      markdown: "x",
    });
    await movePage(db, mara, parent.id, { spaceId: "s_b", parentId: null });
    await trashPage(db, mara, parent.id);
    await createSpace(db, mara, { name: "C" });

    const { events } = await listChanges(db, mara, { after: before });
    expect(events.map((e) => [e.type, e.pageId, e.spaceId])).toEqual([
      ["page.created", parent.id, "s_a"],
      ["page.created", child.id, "s_a"],
      // A move is announced in the old space too, so readers of either space learn about it.
      ["page.moved", parent.id, "s_b"],
      ["page.moved", child.id, "s_b"],
      ["page.moved", parent.id, "s_a"],
      ["page.moved", child.id, "s_a"],
      ["page.trashed", parent.id, "s_b"],
      ["page.trashed", child.id, "s_b"],
      ["space.created", null, expect.any(String)],
    ]);
    expect(events.every((e) => e.actor.type === "user" && e.actor.label === "Mara")).toBe(true);
    const rows = await db.select().from(changeEvent).where(eq(changeEvent.spaceId, "s_me"));
    expect(rows).toEqual([]);
  });

  it("returns nothing without wiki:read", async () => {
    const result = await listChanges(handle.db, { ...ines, scopes: ["notes"] }, {});
    expect(result.events).toEqual([]);
  });
});

describe("webhooks", () => {
  it("refuses private and non-http addresses and non-admins", async () => {
    const { db } = handle;
    await expect(
      createWebhook(db, mara, { url: "http://10.0.0.5/hook" }, undefined, publicDns),
    ).rejects.toThrow();
    await expect(
      createWebhook(db, mara, { url: "ftp://example.com/x" }, undefined, publicDns),
    ).rejects.toThrow();
    await expect(
      createWebhook(db, mara, { url: "https://inside.example.com/x" }, undefined, async () => ["127.0.0.1"]),
    ).rejects.toThrow();
    await expect(
      createWebhook(db, ines, { url: "https://example.com/x" }, undefined, publicDns),
    ).rejects.toThrow(/admin/i);
    await expect(
      createWebhook(db, { ...mara, via: "api_key" }, { url: "https://example.com/x" }, undefined, publicDns),
    ).rejects.toThrow();
  });

  it("delivers subscribed events signed with the secret", async () => {
    const { db } = handle;
    const { webhook: hook, secret } = await createWebhook(
      db,
      mara,
      { url: "https://ai.example.com/hook", events: ["page.created"] },
      undefined,
      publicDns,
    );
    expect(secret).toMatch(/^whsec_/);
    const stored = await db.select({ secret: webhook.secret }).from(webhook).where(eq(webhook.id, hook.id));
    expect(stored[0]?.secret).not.toContain(secret);

    const created = await createPage(db, mara, { spaceId: "s_a", title: "Hello", markdown: "x" });
    await trashPage(db, mara, created.id);
    await runDueJobs(db);

    expect(sent).toHaveLength(1);
    const [first] = sent as [Sent];
    expect(first.url).toBe("https://ai.example.com/hook");
    expect(verify(secret, first)).toBe(true);
    const body = JSON.parse(first.body);
    expect(body).toMatchObject({ type: "page.created", workspaceId: ORG, data: { pageId: created.id } });
    expect(first.body).not.toContain("Hello");
    expect(first.headers.get("octavo-event-type")).toBe("page.created");

    const [row] = await db.select().from(webhook).where(eq(webhook.id, hook.id));
    expect(row).toMatchObject({ lastStatus: 200, failureCount: 0 });
    expect(signatureHeader("whsec_x", "{}", 1)).toBe(
      `t=1,v1=${createHmac("sha256", "whsec_x").update("1.{}").digest("hex")}`,
    );
  });

  it("retries failed deliveries and switches the webhook off after repeated failures", async () => {
    const { db } = handle;
    const { webhook: hook } = await createWebhook(
      db,
      mara,
      { url: "https://down.example.com/hook" },
      undefined,
      publicDns,
    );
    status = 500;
    await createPage(db, mara, { spaceId: "s_a", title: "One", markdown: "x" });
    for (let i = 0; i < 6; i++) {
      await runDueJobs(db);
      await fastForward();
    }
    expect(sent).toHaveLength(6);
    const log = await db.select().from(webhookDelivery).where(eq(webhookDelivery.webhookId, hook.id));
    expect(log.map((d) => d.attempt).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
    let [row] = await db.select().from(webhook).where(eq(webhook.id, hook.id));
    expect(row).toMatchObject({ failureCount: 1, enabled: true });

    await db
      .update(webhook)
      .set({ failureCount: DISABLE_AFTER_FAILURES - 1 })
      .where(eq(webhook.id, hook.id));
    await createPage(db, mara, { spaceId: "s_a", title: "Two", markdown: "x" });
    for (let i = 0; i < 6; i++) {
      await runDueJobs(db);
      await fastForward();
    }
    [row] = await db.select().from(webhook).where(eq(webhook.id, hook.id));
    expect(row?.enabled).toBe(false);
    expect(row?.disabledReason).toBeTruthy();

    // Switched off: no more deliveries are queued. Switching it on again starts fresh.
    sent = [];
    await createPage(db, mara, { spaceId: "s_a", title: "Three", markdown: "x" });
    await runDueJobs(db);
    expect(sent).toHaveLength(0);
    const on = await updateWebhook(db, mara, hook.id, { enabled: true });
    expect(on).toMatchObject({ enabled: true, failureCount: 0, disabledReason: null });
  });

  it("sends a signed test ping and rotates the secret", async () => {
    const { db } = handle;
    const { webhook: hook, secret } = await createWebhook(
      db,
      mara,
      { url: "https://ai.example.com/hook" },
      undefined,
      publicDns,
    );
    const outcome = await sendTestEvent(db, mara, hook.id, { fetch: fakeFetch, resolve: publicDns });
    expect(outcome).toMatchObject({ ok: true, status: 200 });
    expect(verify(secret, sent[0] as Sent)).toBe(true);

    const rotated = await rotateWebhookSecret(db, mara, hook.id);
    expect(rotated.secret).not.toBe(secret);
    await sendTestEvent(db, mara, hook.id, { fetch: fakeFetch, resolve: publicDns });
    expect(verify(rotated.secret, sent[1] as Sent)).toBe(true);
    expect(verify(secret, sent[1] as Sent)).toBe(false);
  });

  it("sends only what its creator can read, and bare access hints for other spaces", async () => {
    const { db } = handle;
    const jonas: Principal = { ...mara, userId: "u_jonas", role: "admin", actorLabel: "Jonas" };
    await db.insert(user).values({ id: "u_jonas", name: "Jonas", email: "jonas@example.test" });
    await db.insert(member).values({
      id: "m3",
      organizationId: ORG,
      userId: "u_jonas",
      role: "admin",
      createdAt: new Date(),
    });
    await db
      .insert(space)
      .values({ id: "s_board", organizationId: ORG, name: "Board", slug: "board", defaultAccess: "none" });
    const { secret } = await createWebhook(
      db,
      jonas,
      { url: "https://ai.example.com/hook" },
      undefined,
      publicDns,
    );

    // Jonas is an admin but not in the private Board space.
    await createPage(db, mara, { spaceId: "s_board", title: "Salaries", markdown: "x" });
    await setSpaceMember(db, mara, "s_board", { userId: "u_ines", role: "viewer" });
    await createPage(db, mara, { spaceId: "s_a", title: "Open", markdown: "x" });
    await runDueJobs(db);

    // Delivery order across jobs is not guaranteed; event ids are.
    const bodies = sent
      .map((s) => JSON.parse(s.body) as { id: string; type: string; data: { actor: unknown } })
      .sort((a, b) => Number(a.id) - Number(b.id));
    expect(bodies.map((b) => b.type)).toEqual(["space.access_changed", "page.created"]);
    expect(bodies[0]?.data.actor).toEqual({ type: "hidden", label: "" });
    expect(sent.every((s) => verify(secret, s))).toBe(true);
  });
});
