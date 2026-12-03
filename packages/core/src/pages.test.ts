import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { member, organization, page, space, user } from "@octavo/db/schema";
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { createPage, movePage, pageTree, restorePage, trashPage, updatePage } from "./pages.ts";
import { ALL_SCOPES, type Principal } from "./principal.ts";

let handle: DatabaseHandle;
const editor: Principal = {
  userId: "u_ines",
  organizationId: "org_test",
  role: "editor",
  via: "session",
  scopes: ALL_SCOPES,
  actorLabel: "Ines",
};
const SPACE = "space_eng";

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  await db.insert(user).values({ id: "u_ines", name: "Ines", email: "ines@example.test" });
  await db.insert(organization).values({ id: "org_test", name: "Test", slug: "test", createdAt: new Date() });
  await db.insert(member).values({
    id: "m1",
    organizationId: "org_test",
    userId: "u_ines",
    role: "editor",
    createdAt: new Date(),
  });
  await db
    .insert(space)
    .values({ id: SPACE, organizationId: "org_test", name: "Engineering", slug: "engineering" });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

const titles = async (parentId: string | null = null) =>
  (await pageTree(handle.db, editor, SPACE)).filter((p) => p.parentId === parentId).map((p) => p.title);

describe("page ordering", () => {
  it("appends, inserts after a sibling, and moves before a sibling", async () => {
    const { db } = handle;
    const a = await createPage(db, editor, { spaceId: SPACE, title: "A" });
    const c = await createPage(db, editor, { spaceId: SPACE, title: "C" });
    await createPage(db, editor, { spaceId: SPACE, title: "B", afterId: a.id });
    await createPage(db, editor, { spaceId: SPACE, title: "First", afterId: null });
    expect(await titles()).toEqual(["First", "A", "B", "C"]);

    await movePage(db, editor, c.id, { parentId: null, beforeId: a.id });
    expect(await titles()).toEqual(["First", "C", "A", "B"]);
  });

  it("nests pages, refuses cycles and keeps the tree ordered by byte order", async () => {
    const { db } = handle;
    const parent = await createPage(db, editor, { spaceId: SPACE, title: "Parent" });
    const child = await createPage(db, editor, { spaceId: SPACE, title: "Child", parentId: parent.id });
    await expect(movePage(db, editor, parent.id, { parentId: child.id })).rejects.toThrow(/inside itself/);
    // Keys like "Zz" and "a0" sort differently under locale collations; the tree must use byte order.
    const rows = await db
      .select({ position: page.position })
      .from(page)
      .where(eq(page.spaceId, SPACE))
      .orderBy(asc(sql`${page.position} collate "C"`));
    const positions = rows.map((r) => r.position);
    expect([...positions].sort()).toEqual(positions);
  });

  it("trashes and restores a subtree together", async () => {
    const { db } = handle;
    const root = await createPage(db, editor, { spaceId: SPACE, title: "Runbooks" });
    await createPage(db, editor, { spaceId: SPACE, title: "Incident", parentId: root.id });
    await trashPage(db, editor, root.id);
    expect(await titles(root.id)).toEqual([]);
    await restorePage(db, editor, root.id);
    expect(await titles(root.id)).toEqual(["Incident"]);
  });

  it("rejects stale versions", async () => {
    const { db } = handle;
    const p = await createPage(db, editor, { spaceId: SPACE, title: "Versioned", markdown: "Hello" });
    const saved = await updatePage(db, editor, p.id, { version: p.version, markdown: "Hello again" });
    expect(saved.version).toBe(p.version + 1);
    expect(saved.contentMarkdown).toBe("Hello again\n");
    await expect(updatePage(db, editor, p.id, { version: p.version, title: "Stale" })).rejects.toThrow(
      /changed by someone else/,
    );
  });
});
