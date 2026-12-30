/* Public links: who may create one, and every way a link stops opening its page and files. */
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import {
  auditLog,
  file,
  member,
  organization,
  page,
  pageShare,
  type TiptapNode,
  user,
  workspaceSettings,
} from "@octavo/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { createPage, deletePage, movePage, restorePage, trashPage, updatePage } from "./pages.ts";
import { ALL_SCOPES, type Principal, type WorkspaceRole } from "./principal.ts";
import { setPageRestrictions } from "./restrictions.ts";
import {
  createShare,
  getShare,
  listShares,
  outsiderDoc,
  removeShare,
  renewShare,
  setShareExpiry,
  sharedFile,
  sharedPage,
} from "./share.ts";
import { archiveSpace, createSpace, ensurePersonalSpace, setSpaceGrant, updateSpace } from "./spaces.ts";

const ORG = "org_share";
let handle: DatabaseHandle;
const db = () => handle.db;
const who = (userId: string, role: WorkspaceRole, extra: Partial<Principal> = {}): Principal => ({
  userId,
  organizationId: ORG,
  role,
  via: "session",
  scopes: ALL_SCOPES,
  actorLabel: userId,
  ...extra,
});
const mara = who("u_mara", "owner");
const jonas = who("u_jonas", "admin");
const ines = who("u_ines", "editor");
const theo = who("u_theo", "viewer");
const notFound = { code: "NOT_FOUND" };
const forever = { days: null };

let open = "";
let closed = "";
let seq = 0;

const settings = (values: Partial<typeof workspaceSettings.$inferInsert>) =>
  db().update(workspaceSettings).set(values).where(eq(workspaceSettings.organizationId, ORG));
const newPage = async (
  input: Partial<Parameters<typeof createPage>[2]> = {},
  by: Principal = mara,
): Promise<string> =>
  (await createPage(db(), by, { spaceId: open, title: `Page ${++seq}`, markdown: "Hello.", ...input })).id;
const tokenOf = (state: { share: { url: string | null } | null }) => state.share?.url?.split("/s/")[1] ?? "";
const share = async (pageId: string, by: Principal = mara) =>
  tokenOf(await createShare(db(), by, pageId, forever));
const opens = (token: string) =>
  sharedPage(db(), token).then(
    () => true,
    (error: { code?: string; message?: string }) => {
      // One neutral answer, whatever the cause.
      expect(error).toMatchObject({ code: "NOT_FOUND", message: "Page not found." });
      return false;
    },
  );
const restrict = (pageId: string, view: { type: "user"; id: string }[], by = mara) =>
  setPageRestrictions(db(), by, pageId, { view, edit: [] });
const statusOf = async (pageId: string) => (await getShare(db(), mara, pageId)).share?.status;

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const now = new Date();
  await db().insert(organization).values({ id: ORG, name: "Fernhill", slug: "fernhill", createdAt: now });
  await db().insert(organization).values({ id: "org_other", name: "Other", slug: "other", createdAt: now });
  for (const u of [mara, jonas, ines, theo]) {
    await db()
      .insert(user)
      .values({ id: u.userId, name: u.userId, email: `${u.userId}@example.test` });
    await db()
      .insert(member)
      .values({ id: `m_${u.userId}`, organizationId: ORG, userId: u.userId, role: u.role, createdAt: now });
  }
  await db().insert(workspaceSettings).values({ organizationId: ORG, publicLinksEnabled: true });
  open = (await createSpace(db(), mara, { name: "Support" })).id;
  closed = (await createSpace(db(), mara, { name: "People", defaultAccess: "none" })).id;
  await setSpaceGrant(db(), mara, closed, { subjectType: "user", subjectId: "u_ines", level: "edit" });
}, 60_000);

beforeEach(async () => {
  await settings({ publicLinksEnabled: true });
});

afterAll(async () => {
  await handle?.close();
});

describe("creating a link", () => {
  it("is off for a new workspace", async () => {
    await settings({ publicLinksEnabled: false });
    const id = await newPage();
    expect(await getShare(db(), ines, id)).toEqual({
      enabled: false,
      canEnable: false,
      blocked: "off",
      closed: false,
      share: null,
    });
    expect((await getShare(db(), jonas, id)).canEnable).toBe(true);
    await expect(createShare(db(), mara, id, forever)).rejects.toMatchObject({ reason: "share.off" });
  });

  it("gives editors a random address and shows readers no address", async () => {
    const id = await newPage({ title: "Guide" });
    const state = await createShare(db(), ines, id, { days: 7 });
    expect(tokenOf(state)).toMatch(/^[0-9A-Za-z]{32}$/);
    expect(state).toMatchObject({ blocked: null, closed: false, share: { status: "active" } });
    const left = (state.share?.expiresAt?.getTime() ?? 0) - Date.now();
    expect(Math.round(left / 86_400_000)).toBe(7);
    expect(await sharedPage(db(), tokenOf(state))).toMatchObject({ company: "Fernhill", title: "Guide" });
    // Asking again keeps the address people already have.
    expect(tokenOf(await createShare(db(), mara, id, forever))).toBe(tokenOf(state));

    const seen = await getShare(db(), theo, id);
    expect(seen).toMatchObject({ blocked: "not_allowed", share: { url: null, status: "active" } });
    for (const change of [
      () => createShare(db(), theo, id, forever),
      () => setShareExpiry(db(), theo, id, forever),
      () => renewShare(db(), theo, id),
      () => removeShare(db(), theo, id),
    ])
      await expect(change()).rejects.toMatchObject({ reason: "share.not_allowed" });
  });

  it("is refused for AI clients and keys", async () => {
    const id = await newPage();
    for (const via of ["oauth", "api_key"] as const) {
      const ai = who("u_mara", "owner", { via });
      await expect(getShare(db(), ai, id)).rejects.toMatchObject({ reason: "api.browser_only" });
      await expect(createShare(db(), ai, id, forever)).rejects.toMatchObject({ reason: "api.browser_only" });
      await expect(removeShare(db(), ai, id)).rejects.toMatchObject({ reason: "api.browser_only" });
    }
  });

  it("is refused for private notes, memory entries, drafts and trashed pages", async () => {
    const own = await ensurePersonalSpace(db(), mara);
    const note = await newPage({ spaceId: own.id });
    const memory = await newPage({ spaceId: own.id, isMemory: true });
    for (const id of [note, memory])
      await expect(createShare(db(), mara, id, forever)).rejects.toMatchObject({
        reason: "share.private_note",
      });
    // Someone else's note does not even exist.
    await expect(createShare(db(), jonas, note, forever)).rejects.toMatchObject(notFound);

    const draft = await newPage({ status: "draft" });
    await expect(createShare(db(), mara, draft, forever)).rejects.toMatchObject({ reason: "share.draft" });
    const gone = await newPage();
    await trashPage(db(), mara, gone);
    await expect(createShare(db(), mara, gone, forever)).rejects.toMatchObject(notFound);
  });

  it("needs a space manager when not everyone can read the page", async () => {
    const inClosed = await newPage({ spaceId: closed });
    const restricted = await newPage();
    await restrict(restricted, [{ type: "user", id: "u_ines" }]);
    const below = await newPage({ parentId: restricted });
    for (const id of [inClosed, restricted, below]) {
      expect(await getShare(db(), ines, id)).toMatchObject({ blocked: "managers_only", closed: true });
      await expect(createShare(db(), ines, id, forever)).rejects.toMatchObject({
        reason: "share.managers_only",
      });
      expect(await opens(await share(id))).toBe(true);
    }
  });
});

describe("a link stops", () => {
  it("when links are switched off, and works again when they are back on", async () => {
    const id = await newPage();
    const token = await share(id);
    await settings({ publicLinksEnabled: false });
    expect(await opens(token)).toBe(false);
    expect(await statusOf(id)).toBe("off");
    await settings({ publicLinksEnabled: true });
    expect(await opens(token)).toBe(true);
  });

  it("when it expires, until it gets a new duration", async () => {
    const id = await newPage();
    const token = await share(id);
    await db()
      .update(pageShare)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(pageShare.pageId, id));
    expect(await opens(token)).toBe(false);
    expect(await statusOf(id)).toBe("expired");
    const state = await setShareExpiry(db(), ines, id, { days: 30 });
    expect(tokenOf(state)).toBe(token);
    expect(await opens(token)).toBe(true);
    expect((await setShareExpiry(db(), ines, id, forever)).share?.expiresAt).toBeNull();
  });

  it("when it is renewed or removed", async () => {
    const id = await newPage();
    const first = await share(id);
    const second = tokenOf(await renewShare(db(), ines, id));
    expect(second).not.toBe(first);
    expect([await opens(first), await opens(second)]).toEqual([false, true]);
    await removeShare(db(), ines, id);
    expect(await opens(second)).toBe(false);
    expect((await getShare(db(), ines, id)).share).toBeNull();
    for (const change of [removeShare, renewShare])
      await expect(change(db(), ines, id)).rejects.toMatchObject(notFound);
  });

  it("when the page is trashed, deleted, unpublished or its space archived", async () => {
    const id = await newPage();
    const token = await share(id);
    await trashPage(db(), mara, id);
    expect(await opens(token)).toBe(false);
    await restorePage(db(), mara, id);
    expect(await opens(token)).toBe(true);
    await db().update(page).set({ status: "draft" }).where(eq(page.id, id));
    expect(await opens(token)).toBe(false);
    await db().update(page).set({ status: "published" }).where(eq(page.id, id));
    await trashPage(db(), mara, id);
    await deletePage(db(), mara, id);
    expect(await opens(token)).toBe(false);

    const old = (await createSpace(db(), mara, { name: "Old" })).id;
    const inOld = await share(await newPage({ spaceId: old }));
    expect(await opens(inOld)).toBe(true);
    await archiveSpace(db(), mara, old);
    expect(await opens(inOld)).toBe(false);
  });

  it("when the page moves to a space that is not open, or its space closes", async () => {
    const id = await newPage();
    const token = await share(id);
    await movePage(db(), mara, id, { spaceId: closed, parentId: null });
    expect(await opens(token)).toBe(false);
    expect(await statusOf(id)).toBe("restricted");

    const space = (await createSpace(db(), mara, { name: "Soon closed" })).id;
    const inside = await share(await newPage({ spaceId: space }));
    await updateSpace(db(), mara, space, { defaultAccess: "none" });
    expect(await opens(inside)).toBe(false);
  });

  it("when a view restriction is added to the page or above it, until a manager renews it", async () => {
    const parent = await newPage();
    const id = await newPage({ parentId: parent });
    const token = await share(id);
    await restrict(parent, [{ type: "user", id: "u_ines" }]);
    expect(await opens(token)).toBe(false);
    expect(await getShare(db(), ines, id)).toMatchObject({
      blocked: "managers_only",
      share: { status: "restricted" },
    });
    await expect(renewShare(db(), ines, id)).rejects.toMatchObject({ reason: "share.managers_only" });
    const renewed = tokenOf(await renewShare(db(), mara, id));
    expect([await opens(token), await opens(renewed)]).toEqual([false, true]);

    // Changing the list later, or adding another one, counts as a new restriction.
    await restrict(parent, [{ type: "user", id: "u_theo" }]);
    expect(await opens(renewed)).toBe(false);
    const again = tokenOf(await renewShare(db(), mara, id));
    await restrict(id, [{ type: "user", id: "u_ines" }]);
    expect(await opens(again)).toBe(false);
  });

  it("but not when only editing is restricted", async () => {
    const id = await newPage();
    const token = await share(id);
    await setPageRestrictions(db(), mara, id, { view: [], edit: [{ type: "user", id: "u_ines" }] });
    expect(await opens(token)).toBe(true);
  });

  it("and unknown or malformed tokens look the same", async () => {
    const token = await share(await newPage());
    for (const wrong of ["", "x", token.slice(1), `${token}a`, token.toLowerCase(), "%", "a".repeat(5000)])
      if (wrong !== token) expect(await opens(wrong)).toBe(false);
  });
});

describe("what outsiders get", () => {
  it("drops links to pages, people and dates, and everything internal", async () => {
    const other = await newPage({ title: "Internal" });
    const id = await newPage({
      markdown: `See [Internal](/pages/${other}), ask [Ines](/people/u_ines), visit [us](https://example.com) or [here](#top).`,
    });
    const result = await sharedPage(db(), await share(id));
    expect(Object.keys(result).sort()).toEqual(["company", "content", "icon", "title", "updatedAt"]);
    const sent = JSON.stringify(result);
    for (const secret of [other, "u_ines", "u_mara", ORG, open, id]) expect(sent).not.toContain(secret);
    for (const word of ["Internal", "Ines", "https://example.com", "#top"]) expect(sent).toContain(word);
  });

  it("keeps only known attributes and routes the page's files through the link", () => {
    const doc: TiptapNode = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { textAlign: "center", author: "u_ines" },
          content: [{ type: "text", text: "Hi" }],
        },
        { type: "image", attrs: { fileId: "f1", alt: "Robot", uploadedBy: "u_ines" } },
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "Plan",
              marks: [{ type: "link", attrs: { href: "/api/files/f2?download", title: "u_ines" } }],
            },
            { type: "text", text: "Bad", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] },
          ],
        },
      ],
    };
    expect(outsiderDoc(doc, "tok").content).toEqual([
      { type: "paragraph", attrs: { textAlign: "center" }, content: [{ type: "text", text: "Hi" }] },
      { type: "image", attrs: { fileId: "f1", alt: "Robot" } },
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "Plan",
            marks: [{ type: "link", attrs: { href: "/api/files/f2?share=tok" } }],
          },
          { type: "text", text: "Bad" },
        ],
      },
    ]);
  });
});

describe("files", () => {
  const addFile = async (id: string, pageId: string | null, organizationId = ORG) => {
    await db()
      .insert(file)
      .values({
        id,
        organizationId,
        uploaderId: "u_mara",
        pageId,
        name: `${id}.png`,
        mimeType: "image/png",
        size: 3,
        storageKey: `2026/01/${id}.png`,
        sha256: id,
      });
    return id;
  };
  const image = (fileId: string): TiptapNode => ({ type: "image", attrs: { fileId } });
  const showing = async (id: string, ...files: string[]) => {
    const [row] = await db().select({ version: page.version }).from(page).where(eq(page.id, id));
    await updatePage(db(), mara, id, {
      version: row?.version ?? 1,
      content: { type: "doc", content: files.map(image) },
    });
  };

  it("open only while the page shows them", async () => {
    const id = await newPage();
    const token = await share(id);
    await addFile("shown", id);
    await addFile("unused", id);
    await showing(id, "shown");
    expect((await sharedFile(db(), token, "shown")).id).toBe("shown");
    await expect(sharedFile(db(), token, "unused")).rejects.toMatchObject(notFound);
    await showing(id);
    await expect(sharedFile(db(), token, "shown")).rejects.toMatchObject(notFound);
  });

  it("stop with the link, and never open with another page's link", async () => {
    const id = await newPage();
    const token = await share(id);
    const elsewhere = await share(await newPage());
    await addFile("linked", id);
    await showing(id, "linked");
    await expect(sharedFile(db(), elsewhere, "linked")).rejects.toMatchObject(notFound);
    await settings({ publicLinksEnabled: false });
    await expect(sharedFile(db(), token, "linked")).rejects.toMatchObject(notFound);
  });

  it("of closed pages, notes and other workspaces stay shut even when the page names them", async () => {
    const own = await ensurePersonalSpace(db(), jonas);
    const id = await newPage();
    const token = await share(id);
    await addFile("secret", await newPage({ spaceId: closed }));
    await addFile("noted", await newPage({ spaceId: own.id }, jonas));
    await addFile("foreign", null, "org_other");
    await addFile("common", await newPage());
    await showing(id, "secret", "noted", "foreign", "common");
    for (const fileId of ["secret", "noted", "foreign"])
      await expect(sharedFile(db(), token, fileId)).rejects.toMatchObject(notFound);
    expect((await sharedFile(db(), token, "common")).id).toBe("common");
  });
});

describe("admins", () => {
  it("list every link and end any of them, without titles they may not read", async () => {
    await db().delete(pageShare);
    const own = await newPage({ title: "Guide" });
    await share(own);
    const hidden = await newPage({ title: "Salaries", spaceId: closed });
    await share(hidden);
    await expect(listShares(db(), ines)).rejects.toMatchObject({ reason: "access.admin_only" });
    const list = await listShares(db(), jonas);
    expect(list.map((s) => s.pageId).sort()).toEqual([own, hidden].sort());
    expect(list.find((s) => s.pageId === own)).toMatchObject({
      title: "Guide",
      spaceName: "Support",
      status: "active",
      createdByName: "u_mara",
    });
    const secret = list.find((s) => s.pageId === hidden);
    expect(secret).toMatchObject({ title: null, spaceName: null });
    await removeShare(db(), jonas, hidden);
    expect((await listShares(db(), jonas)).map((s) => s.pageId)).toEqual([own]);
  });

  it("find every change in the audit log, never the address", async () => {
    const id = await newPage();
    const tokens = [await share(id)];
    await setShareExpiry(db(), mara, id, { days: 90 });
    tokens.push(tokenOf(await renewShare(db(), mara, id)));
    await removeShare(db(), mara, id);
    const rows = await db()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.organizationId, ORG), eq(auditLog.targetId, id)));
    expect(
      rows
        .map((r) => r.action)
        .filter((a) => a.startsWith("page.share_"))
        .sort(),
    ).toEqual(["page.share_create", "page.share_remove", "page.share_renew", "page.share_update"]);
    for (const token of tokens) expect(JSON.stringify(rows)).not.toContain(token);
  });
});
