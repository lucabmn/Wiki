/* Page templates and duplicated pages: rights, stripped outlines, files of their own, copied restrictions. */
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import {
  auditLog,
  file,
  inboxNotice,
  member,
  organization,
  page,
  pageLink,
  type TiptapNode,
  user,
  workspaceSettings,
} from "@octavo/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { dateHref, personHref } from "./chips.ts";
import { duplicatePage, MAX_DUPLICATE_PAGES } from "./duplicate.ts";
import { fileIdsOf } from "./files/copy.ts";
import { getFile, uploadFile } from "./files/service.ts";
import type { StorageDriver } from "./files/storage.ts";
import { createGroup } from "./groups.ts";
import { createPage, deletePage, getPage, pageTree, trashPage, updatePage } from "./pages.ts";
import { ALL_SCOPES, type Principal, type WorkspaceRole } from "./principal.ts";
import { getPageRestrictions, setPageRestrictions } from "./restrictions.ts";
import { archiveSpace, createSpace, ensurePersonalSpace, setSpaceGrant } from "./spaces.ts";
import {
  createPageFromTemplate,
  createTemplate,
  deleteTemplate,
  getTemplate,
  listTemplates,
  renameTemplate,
  templateContent,
  templateContentForPage,
} from "./templates.ts";

const ORG = "org_tpl";
const OTHER = "org_other";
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
const lena = who("u_lena", "editor");
const theo = who("u_theo", "viewer");
const eve = who("u_eve", "owner", { organizationId: OTHER });

const blobs = new Map<string, Uint8Array>();
const storage: StorageDriver = {
  kind: "fs",
  put: async (key, body) => {
    blobs.set(key, body);
  },
  get: async (key) => {
    const bytes = blobs.get(key);
    return bytes ? (new Response(new Uint8Array(bytes)).body as ReadableStream<Uint8Array>) : null;
  },
  delete: async (key) => {
    blobs.delete(key);
  },
};

const notFound = { code: "NOT_FOUND" };
const forbidden = { code: "FORBIDDEN" };
const s = { open: "", people: "", read: "" };

const text = (value: string, href?: string): TiptapNode => ({
  type: "text",
  text: value,
  ...(href ? { marks: [{ type: "link", attrs: { href } }] } : {}),
});
const p = (...content: TiptapNode[]): TiptapNode => ({ type: "paragraph", content });
const doc = (...content: TiptapNode[]): TiptapNode => ({ type: "doc", content });
const attachment = (fileId: string): TiptapNode => ({
  type: "attachment",
  attrs: { fileId, name: "plan.txt", size: 5 },
});

async function withFile(principal: Principal, pageId: string) {
  const uploaded = await uploadFile(
    db(),
    storage,
    principal,
    { name: "plan.txt", bytes: new TextEncoder().encode("hello"), pageId },
    { maxBytes: 1000 },
  );
  const current = await getPage(db(), principal, pageId);
  await updatePage(db(), principal, pageId, {
    version: current.version,
    content: doc(p(text("Plan", `/api/files/${uploaded.id}?download`)), attachment(uploaded.id)),
  });
  return uploaded.id;
}

const actions = async (action: string) =>
  db()
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.organizationId, ORG), eq(auditLog.action, action)));

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const createdAt = new Date();
  for (const id of [ORG, OTHER])
    await db().insert(organization).values({ id, name: id, slug: id, createdAt });
  for (const u of [mara, jonas, ines, lena, theo, eve]) {
    await db()
      .insert(user)
      .values({ id: u.userId, name: u.userId.slice(2), email: `${u.userId}@example.test` });
    await db()
      .insert(member)
      .values({
        id: `m_${u.userId}`,
        organizationId: u.organizationId,
        userId: u.userId,
        role: u.role,
        createdAt,
      });
  }
  await db()
    .insert(workspaceSettings)
    .values({ organizationId: ORG, aiWriteEnabled: true, aiWriteReview: false });
  s.open = (await createSpace(db(), mara, { name: "Open" })).id;
  s.people = (await createSpace(db(), ines, { name: "People", defaultAccess: "none" })).id;
  s.read = (await createSpace(db(), mara, { name: "Playbook", defaultAccess: "read" })).id;
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("template content", () => {
  it("clears ticks, people and dates and keeps everything else", () => {
    const source = doc(
      p(
        text("Owner: "),
        text("@Mara", personHref("u_mara")),
        text(" until "),
        text("5 May", dateHref("2027-05-05")),
        text(" at the latest"),
      ),
      {
        type: "taskList",
        content: [{ type: "taskItem", attrs: { checked: true }, content: [p(text("Order laptop"))] }],
      },
      p(text("Handbook", "/pages/abc"), text(" and "), text("web", "https://example.test")),
    );
    const cleaned = templateContent(source);
    expect(cleaned.content?.[0]?.content?.map((n) => n.text)).toEqual(["Owner: ", "until ", "at the latest"]);
    expect(cleaned.content?.[1]?.content?.[0]?.attrs?.checked).toBe(false);
    expect(cleaned.content?.[2]).toEqual(source.content?.[2]);
    expect(source.content?.[1]?.content?.[0]?.attrs?.checked).toBe(true);
  });
});

describe("templates", () => {
  it("are saved with edit rights in the space, everywhere only by admins", async () => {
    const source = await createPage(db(), ines, {
      spaceId: s.open,
      title: "Weekly",
      markdown: "## Agenda",
      icon: "📋",
    });
    const own = await createTemplate(db(), storage, ines, {
      pageId: source.id,
      name: "  Weekly  ",
      spaceId: s.open,
    });
    expect(own).toMatchObject({ name: "Weekly", icon: "📋", space: { id: s.open }, canManage: true });
    await expect(
      createTemplate(db(), storage, ines, { pageId: source.id, name: "All", spaceId: null }),
    ).rejects.toMatchObject({ reason: "access.admin_only" });
    await expect(
      createTemplate(db(), storage, ines, { pageId: source.id, name: "X", spaceId: s.read }),
    ).rejects.toMatchObject({ reason: "template.not_allowed" });
    await expect(
      createTemplate(db(), storage, theo, { pageId: source.id, name: "X", spaceId: s.open }),
    ).rejects.toMatchObject(forbidden);
    await expect(
      createTemplate(db(), storage, ines, { pageId: source.id, name: " ", spaceId: s.open }),
    ).rejects.toMatchObject({ reason: "template.name_missing" });
    const everywhere = await createTemplate(db(), storage, jonas, {
      pageId: source.id,
      name: "All",
      spaceId: null,
    });
    expect(everywhere.space).toBeNull();
    // An API key of an admin is not an admin session.
    const key = { ...jonas, via: "api_key" as const, client: "Script" };
    await expect(renameTemplate(db(), key, everywhere.id, { name: "No" })).rejects.toMatchObject(forbidden);

    expect((await listTemplates(db(), theo)).map((t) => [t.name, t.canManage])).toEqual([
      ["All", false],
      ["Weekly", false],
    ]);
    expect((await listTemplates(db(), ines, { spaceId: s.read })).map((t) => t.name)).toEqual(["All"]);
    await expect(renameTemplate(db(), theo, own.id, { name: "Mine" })).rejects.toMatchObject(forbidden);
    await expect(deleteTemplate(db(), ines, everywhere.id)).rejects.toMatchObject(forbidden);
    expect(await renameTemplate(db(), lena, own.id, { name: "Weekly sync" })).toMatchObject({
      name: "Weekly sync",
    });
    await deleteTemplate(db(), lena, own.id);
    await deleteTemplate(db(), jonas, everywhere.id);
    expect(await listTemplates(db(), mara)).toEqual([]);
    expect(await actions("template.create")).toHaveLength(2);
    expect(await actions("template.rename")).toHaveLength(1);
    expect(await actions("template.delete")).toHaveLength(2);
  });

  it("never come from pages the caller cannot read or from private notes", async () => {
    const hidden = await createPage(db(), ines, { spaceId: s.people, title: "Pay" });
    await expect(
      createTemplate(db(), storage, lena, { pageId: hidden.id, name: "Pay", spaceId: s.open }),
    ).rejects.toMatchObject(notFound);
    const mine = await ensurePersonalSpace(db(), ines);
    const note = await createPage(db(), ines, { spaceId: mine.id, title: "Note" });
    for (const spaceId of [s.open, mine.id]) {
      await expect(
        createTemplate(db(), storage, ines, { pageId: note.id, name: "Note", spaceId }),
      ).rejects.toMatchObject({ reason: "template.shared_only" });
    }
    const shared = await createPage(db(), ines, { spaceId: s.open, title: "Shared" });
    await expect(
      createTemplate(db(), storage, ines, { pageId: shared.id, name: "Shared", spaceId: mine.id }),
    ).rejects.toMatchObject({ reason: "template.shared_only" });
  });

  it("of a space stay with its readers, and other workspaces see nothing", async () => {
    const source = await createPage(db(), ines, { spaceId: s.people, title: "Interview" });
    const template = await createTemplate(db(), storage, ines, {
      pageId: source.id,
      name: "Interview",
      spaceId: s.people,
    });
    for (const other of [lena, jonas, theo, eve]) {
      expect(await listTemplates(db(), other)).toEqual([]);
      await expect(getTemplate(db(), other, template.id)).rejects.toMatchObject(notFound);
      await expect(renameTemplate(db(), other, template.id, { name: "x" })).rejects.toMatchObject(notFound);
      await expect(
        createPageFromTemplate(db(), storage, other, template.id, { spaceId: s.open }),
      ).rejects.toMatchObject(notFound);
    }
    const limited = { ...ines, via: "api_key" as const, client: "Script", spaceIds: [s.open] };
    expect(await listTemplates(db(), limited)).toEqual([]);
    await setSpaceGrant(db(), ines, s.people, { subjectType: "user", subjectId: "u_lena", level: "read" });
    expect(await listTemplates(db(), lena)).toMatchObject([{ id: template.id, canManage: false }]);
    await deleteTemplate(db(), ines, template.id);
  });

  it("carry files of their own that follow the template", async () => {
    const source = await createPage(db(), ines, { spaceId: s.people, title: "Contract" });
    const original = await withFile(ines, source.id);
    const template = await createTemplate(db(), storage, ines, {
      pageId: source.id,
      name: "Contract",
      spaceId: s.people,
    });
    const { content } = await getTemplate(db(), ines, template.id);
    const [copy, ...rest] = fileIdsOf(content);
    expect(rest).toEqual([]);
    expect(copy).not.toBe(original);
    expect(content.content?.[0]?.content?.[0]?.marks?.[0]?.attrs?.href).toBe(`/api/files/${copy}?download`);

    // The template's readers only, although the file belongs to no page.
    const id = copy as string;
    expect((await getFile(db(), ines, id)).pageId).toBeNull();
    for (const other of [theo, jonas, eve])
      await expect(getFile(db(), other, id)).rejects.toMatchObject(notFound);

    // The template outlives its page.
    await trashPage(db(), ines, source.id);
    await deletePage(db(), ines, source.id);
    const made = await createPageFromTemplate(db(), storage, ines, template.id, { spaceId: s.open });
    expect(made).toMatchObject({ title: "Contract", createdBy: "u_ines" });
    const [onPage] = fileIdsOf(made.content);
    expect(onPage).not.toBe(id);
    expect(await getFile(db(), theo, onPage as string)).toMatchObject({ pageId: made.id });

    const empty = await createPage(db(), ines, { spaceId: s.open });
    const filled = await templateContentForPage(db(), storage, ines, template.id, empty.id);
    expect(await getFile(db(), theo, fileIdsOf(filled.content)[0] as string)).toMatchObject({
      pageId: empty.id,
    });
    await expect(templateContentForPage(db(), storage, theo, template.id, empty.id)).rejects.toMatchObject(
      notFound,
    );

    await deleteTemplate(db(), ines, template.id);
    await expect(getFile(db(), ines, id)).rejects.toMatchObject(notFound);
    expect(await db().select().from(file).where(isNull(file.pageId))).toEqual([]);
    expect(await getFile(db(), theo, onPage as string)).toBeTruthy();
  });

  it("do not leave files behind when the page cannot be created", async () => {
    const source = await createPage(db(), ines, { spaceId: s.open, title: "Form" });
    await withFile(ines, source.id);
    const template = await createTemplate(db(), storage, jonas, {
      pageId: source.id,
      name: "Form",
      spaceId: null,
    });
    const before = blobs.size;
    await expect(
      createPageFromTemplate(db(), storage, theo, template.id, { spaceId: s.open }),
    ).rejects.toMatchObject(forbidden);
    expect(blobs.size).toBe(before);
    await deleteTemplate(db(), jonas, template.id);
  });

  it("disappear with an archived space", async () => {
    const space = await createSpace(db(), mara, { name: "Old" });
    const source = await createPage(db(), mara, { spaceId: space.id, title: "Old" });
    const template = await createTemplate(db(), storage, mara, {
      pageId: source.id,
      name: "Old",
      spaceId: space.id,
    });
    await archiveSpace(db(), mara, space.id);
    await expect(getTemplate(db(), mara, template.id)).rejects.toMatchObject(notFound);
  });
});

describe("duplicating pages", () => {
  it("puts the copy behind the original, as the caller's page, without telling anyone", async () => {
    const first = await createPage(db(), ines, { spaceId: s.open, title: "First", icon: "🌱" });
    const next = await createPage(db(), ines, { spaceId: s.open, title: "Next", afterId: first.id });
    const content = doc(p(text("@theo", personHref("u_theo"))));
    await updatePage(db(), ines, first.id, { version: first.version, content });
    const notices = await db().$count(inboxNotice);
    const { page: copy, count } = await duplicatePage(db(), storage, lena, first.id, {
      title: "First (Kopie)",
    });
    expect(count).toBe(1);
    expect(copy).toMatchObject({
      title: "First (Kopie)",
      icon: "🌱",
      createdBy: "u_lena",
      parentId: null,
      version: 1,
    });
    expect(copy.content).toEqual(content);
    expect(await db().$count(inboxNotice)).toBe(notices);
    const order = (await pageTree(db(), ines, s.open)).map((x) => x.id);
    expect(order.indexOf(copy.id)).toBe(order.indexOf(first.id) + 1);
    expect(order.indexOf(next.id)).toBe(order.indexOf(copy.id) + 1);
    expect((await duplicatePage(db(), storage, ines, first.id)).page.title).toBe("First (copy)");
    expect((await actions("page.duplicate")).find((a) => a.targetId === copy.id)?.metadata).toEqual({
      from: first.id,
      count: 1,
    });
  });

  it("needs edit rights in the space and read access to the page", async () => {
    const inRead = await createPage(db(), mara, { spaceId: s.read, title: "Pitch" });
    await expect(duplicatePage(db(), storage, ines, inRead.id)).rejects.toMatchObject(forbidden);
    const hidden = await createPage(db(), ines, { spaceId: s.people, title: "Pay" });
    await expect(duplicatePage(db(), storage, lena, inRead.id)).rejects.toMatchObject(forbidden);
    await expect(duplicatePage(db(), storage, theo, hidden.id)).rejects.toMatchObject(notFound);
    await expect(duplicatePage(db(), storage, eve, hidden.id)).rejects.toMatchObject(notFound);
    const mine = await ensurePersonalSpace(db(), ines);
    const memory = await createPage(db(), ines, { spaceId: mine.id, title: "Likes tea", isMemory: true });
    await expect(duplicatePage(db(), storage, ines, memory.id)).rejects.toMatchObject({
      reason: "page.duplicate_memory",
    });
    const note = await createPage(db(), ines, { spaceId: mine.id, title: "Note" });
    expect((await duplicatePage(db(), storage, ines, note.id)).page.spaceId).toBe(mine.id);
    expect((await actions("page.duplicate")).some((a) => a.targetLabel?.startsWith("Note"))).toBe(false);
  });

  it("keeps restrictions, so a restricted page never opens up", async () => {
    const team = await createGroup(db(), jonas, { name: "Team", memberIds: ["u_ines", "u_lena"] });
    const secret = await createPage(db(), ines, { spaceId: s.open, title: "Secret" });
    await setPageRestrictions(db(), mara, secret.id, {
      view: [{ type: "group", id: team.id }],
      edit: [{ type: "user", id: "u_ines" }],
    });
    const fileId = await withFile(ines, secret.id);
    // Lena may read but not edit the original; the copy is hers to edit, and as closed as before.
    const { page: copy } = await duplicatePage(db(), storage, lena, secret.id);
    expect(await getPage(db(), lena, copy.id)).toMatchObject({ canEdit: true, restricted: true });
    for (const other of [jonas, theo])
      await expect(getPage(db(), other, copy.id)).rejects.toMatchObject(notFound);
    const lists = await getPageRestrictions(db(), mara, copy.id);
    expect(lists.view.map((x) => x.id)).toContain(team.id);
    expect(lists.edit.map((x) => x.id)).toEqual(expect.arrayContaining(["u_ines", "u_lena"]));
    const [copiedFile] = fileIdsOf(copy.content);
    expect(copiedFile).not.toBe(fileId);
    expect(await getFile(db(), lena, copiedFile as string)).toMatchObject({
      pageId: copy.id,
      uploaderId: "u_lena",
    });
    await expect(getFile(db(), theo, copiedFile as string)).rejects.toMatchObject(notFound);
  });

  it("copies readable subpages, links them to each other and leaves hidden ones out", async () => {
    const root = await createPage(db(), ines, { spaceId: s.open, title: "Root" });
    const child = await createPage(db(), ines, { spaceId: s.open, parentId: root.id, title: "Child" });
    const grandchild = await createPage(db(), ines, {
      spaceId: s.open,
      parentId: child.id,
      title: "Grandchild",
    });
    const hidden = await createPage(db(), mara, { spaceId: s.open, parentId: root.id, title: "Hidden" });
    await setPageRestrictions(db(), mara, hidden.id, { view: [{ type: "user", id: "u_mara" }], edit: [] });
    await updatePage(db(), ines, root.id, {
      version: root.version,
      content: doc(p(text("Child", `/pages/${child.id}`), text("Other", "/pages/elsewhere"))),
    });
    expect((await duplicatePage(db(), storage, lena, root.id)).count).toBe(1);
    const { page: copy, count } = await duplicatePage(db(), storage, lena, root.id, { withSubpages: true });
    expect(count).toBe(3);
    const tree = await pageTree(db(), mara, s.open);
    const copiedChild = tree.find((x) => x.parentId === copy.id);
    expect(copiedChild).toMatchObject({ title: "Child" });
    expect(tree.filter((x) => x.parentId === copy.id)).toHaveLength(1);
    expect(tree.find((x) => x.parentId === copiedChild?.id)).toMatchObject({ title: "Grandchild" });
    expect(copy.content.content?.[0]?.content?.map((n) => n.marks?.[0]?.attrs?.href)).toEqual([
      `/pages/${copiedChild?.id}`,
      "/pages/elsewhere",
    ]);
    expect(grandchild.id).not.toBe(copiedChild?.id);
    const links = await db().select().from(pageLink).where(eq(pageLink.sourcePageId, copy.id));
    expect(links.map((l) => l.targetPageId)).toEqual([copiedChild?.id]);
  });

  it("copies a bounded number of pages", async () => {
    const root = await createPage(db(), ines, { spaceId: s.open, title: "Big" });
    await db()
      .insert(page)
      .values(
        Array.from({ length: MAX_DUPLICATE_PAGES }, (_, i) => ({
          organizationId: ORG,
          spaceId: s.open,
          parentId: root.id,
          title: `Page ${i}`,
          slug: `page-${i}`,
          content: doc(p()),
          position: `a${i}`,
        })),
      );
    await expect(duplicatePage(db(), storage, ines, root.id, { withSubpages: true })).rejects.toMatchObject({
      reason: "page.duplicate_too_many",
    });
  });
});
