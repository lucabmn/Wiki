import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { member, organization, pageVersion, space, user } from "@octavo/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { markdownToTiptap } from "./markdown.ts";
import { createPage, getPage, listVersions, restoreVersion, updatePage } from "./pages.ts";
import { ALL_SCOPES, type Principal } from "./principal.ts";

let handle: DatabaseHandle;
const principal = (userId: string, role: Principal["role"]): Principal => ({
  userId,
  organizationId: "org_v",
  role,
  via: "session",
  scopes: ALL_SCOPES,
  actorLabel: userId,
});
const mara = principal("u_mara", "owner");
const jonas = principal("u_jonas", "admin");
const theo = principal("u_theo", "viewer");

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  for (const [id, name] of [
    ["u_mara", "Mara"],
    ["u_jonas", "Jonas"],
    ["u_theo", "Theo"],
  ] as const) {
    await db.insert(user).values({ id, name, email: `${id}@example.test` });
  }
  await db.insert(organization).values({ id: "org_v", name: "V", slug: "v", createdAt: new Date() });
  for (const p of [mara, jonas, theo]) {
    await db.insert(member).values({
      id: `m_${p.userId}`,
      organizationId: "org_v",
      userId: p.userId,
      role: p.role,
      createdAt: new Date(),
    });
  }
  await db.insert(space).values({ id: "s_v", organizationId: "org_v", name: "Ops", slug: "ops" });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("page versions", () => {
  it("keeps someone else's state when you overwrite it, and restores it", async () => {
    const { db } = handle;
    const created = await createPage(db, mara, { spaceId: "s_v", title: "Rota", markdown: "Mara's draft" });
    const byJonas = await updatePage(db, jonas, created.id, {
      version: created.version,
      content: markdownToTiptap("Jonas's edit"),
    });
    // Mara overwrites Jonas a moment later; Jonas's text must land in the history.
    await updatePage(db, mara, created.id, {
      version: byJonas.version,
      content: markdownToTiptap("Mara's overwrite"),
    });

    const versions = await listVersions(db, mara, created.id);
    expect(versions.map((v) => v.author?.name)).toEqual(["Jonas", "Mara"]);
    const jonasVersion = versions[0];
    if (!jonasVersion) throw new Error("missing version");

    const restored = await restoreVersion(db, mara, created.id, jonasVersion.id);
    expect(restored.contentMarkdown).toBe("Jonas's edit\n");
    const page = await getPage(db, mara, created.id);
    expect(page.version).toBe(restored.version);
    // The overwritten state is itself snapshotted before the restore.
    const rows = await db.select().from(pageVersion).where(eq(pageVersion.pageId, created.id));
    expect(rows).toHaveLength(3);
  });

  it("refuses restores by viewers", async () => {
    const { db } = handle;
    const created = await createPage(db, mara, { spaceId: "s_v", title: "Policy", markdown: "v1" });
    await updatePage(db, jonas, created.id, { version: created.version, markdown: "v2" });
    const [version] = await listVersions(db, theo, created.id);
    if (!version) throw new Error("missing version");
    await expect(restoreVersion(db, theo, created.id, version.id)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});
