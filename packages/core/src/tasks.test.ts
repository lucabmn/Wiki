import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import {
  auditLog,
  changeEvent,
  inboxNotice,
  member,
  memberSettings,
  organization,
  page,
  pageReview,
  pageTask,
  pageVersion,
  user,
  workspaceSettings,
} from "@octavo/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { pageAccessFor } from "./access.ts";
import { personToken, splitPeople, tasksOf, withTaskDone } from "./chips.ts";
import { createComment, updateComment } from "./comments.ts";
import { createGroup } from "./groups.ts";
import { markdownToTiptap } from "./markdown.ts";
import { getNotificationSettings, mailNotice, setNotificationSettings } from "./notice-mail.ts";
import { listNotices, markNoticesRead } from "./notices.ts";
import { createPage, getPage, movePage, restoreVersion, trashPage, updatePage } from "./pages.ts";
import { listPageReaders, listPeople, pageReaders } from "./people.ts";
import { ALL_SCOPES, type Principal, type WorkspaceRole } from "./principal.ts";
import { setPageRestrictions } from "./restrictions.ts";
import { createSpace, ensurePersonalSpace, setSpaceGrant } from "./spaces.ts";
import { addOwnTask, countOpenTasks, listTasks, setTaskDone } from "./tasks.ts";

const sent = vi.hoisted(() => [] as { to: string; subject: string; text: string }[]);
vi.mock("@octavo/auth/mail", () => ({
  sendMail: async (mail: { to: string; subject: string; text: string }) => void sent.push(mail),
  actionMail: (body: string, label: string, url: string) => ({ text: `${body}\n${label}: ${url}` }),
}));

const ORG = "org_tasks";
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
const everyone = [mara, jonas, ines, lena, theo];
const claude = (extra: Partial<Principal> = {}) =>
  who("u_ines", "editor", { via: "oauth", client: "Claude", actorLabel: "Claude for ines", ...extra });

const task = (text: string, person?: Principal, day?: string, done = false) =>
  `- [${done ? "x" : " "}] ${text}${person ? ` [@${person.userId}](/people/${person.userId})` : ""}${day ? ` [day](/date/${day})` : ""}`;

const s: Record<string, string> = {};
const make = (by: Principal, spaceId: string, markdown: string, title = "Page", parentId?: string) =>
  createPage(db(), by, { spaceId, title, markdown, parentId: parentId ?? null });
const save = async (by: Principal, id: string, markdown: string) =>
  updatePage(db(), by, id, { version: (await getPage(db(), by, id)).version, markdown });
const rows = (pageId: string) =>
  db().select().from(pageTask).where(eq(pageTask.pageId, pageId)).orderBy(pageTask.index);
const notices = async (person: Principal) =>
  (await listNotices(db(), person)).items.map((n) => ({
    kind: n.kind,
    link: n.link,
    count: n.count,
    data: n.data,
  }));
const kinds = async (person: Principal) => (await notices(person)).map((n) => n.kind);

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const now = new Date();
  await db().insert(organization).values({ id: ORG, name: "Tasks", slug: "tasks", createdAt: now });
  await db().insert(user).values({ id: "u_out", name: "Outsider", email: "out@example.test" });
  for (const u of everyone) {
    await db()
      .insert(user)
      .values({
        id: u.userId,
        name: `${u.userId.slice(2)} Person`,
        email: `${u.userId}@example.test`,
        locale: "en",
      });
    await db()
      .insert(member)
      .values({ id: `m_${u.userId}`, organizationId: ORG, userId: u.userId, role: u.role, createdAt: now });
  }
  await db()
    .insert(workspaceSettings)
    .values({ organizationId: ORG, aiWriteEnabled: true, aiWriteReview: false });
  const team = (await createGroup(db(), jonas, { name: "People team", memberIds: ["u_ines"] })).id;
  s.open = (await createSpace(db(), mara, { name: "Open" })).id;
  s.read = (await createSpace(db(), mara, { name: "Read", defaultAccess: "read" })).id;
  s.closed = (await createSpace(db(), mara, { name: "Closed", defaultAccess: "none" })).id;
  await setSpaceGrant(db(), mara, s.closed, { subjectType: "group", subjectId: team, level: "edit" });
  await setSpaceGrant(db(), mara, s.closed, { subjectType: "user", subjectId: "u_theo", level: "comment" });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

beforeEach(async () => {
  sent.length = 0;
  await db().delete(inboxNotice);
  await db().delete(page);
});

describe("chips", () => {
  it("ticks one item by its position", () => {
    const doc = markdownToTiptap("- [ ] a\n  - [ ] b\n- [ ] c\n\n1. x\n   - [ ] d");
    for (let i = 0; i < 4; i++) {
      const next = withTaskDone(doc, i, true);
      expect(tasksOf(next).map((t) => t.done)).toEqual([0, 1, 2, 3].map((n) => n === i));
      expect(tasksOf(next).map((t) => t.text)).toEqual(["a", "b", "c", "d"]);
    }
    expect(withTaskDone(doc, 9, true)).toBe(doc);
  });

  it("keeps people in plain text", () => {
    const token = personToken({ id: "u1", name: "Ann [x]" });
    expect(splitPeople(`Hi ${token}, ok`)).toEqual([
      { type: "text", text: "Hi " },
      { type: "person", id: "u1", name: "Ann x" },
      { type: "text", text: ", ok" },
    ]);
  });
});

describe("who can read a page", () => {
  it("matches the access rules for every member", async () => {
    const parent = await make(mara, s.open as string, "x");
    const child = await make(mara, s.open as string, "x", "Child", parent.id);
    await setPageRestrictions(db(), mara, parent.id, {
      view: [
        { type: "user", id: "u_ines" },
        { type: "user", id: "u_theo" },
      ],
      edit: [],
    });
    const grandchild = await make(mara, s.open as string, "x", "Grandchild", child.id);
    await setPageRestrictions(db(), mara, grandchild.id, {
      view: [{ type: "user", id: "u_theo" }],
      edit: [],
    });
    const closed = await make(mara, s.closed as string, "x");
    const own = await make(ines, (await ensurePersonalSpace(db(), ines)).id, "x");
    const trashed = await make(mara, s.open as string, "x");
    await trashPage(db(), mara, trashed.id);
    for (const { id } of [parent, child, grandchild, closed, own, trashed]) {
      const expected: string[] = [];
      for (const person of everyone) if (await pageAccessFor(db(), person, id)) expected.push(person.userId);
      const readers = await pageReaders(db(), ORG, id);
      expect(readers.map((r) => r.id).sort()).toEqual(expected.sort());
    }
    await expect(listPageReaders(db(), lena, { pageId: parent.id })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const found = await listPageReaders(db(), ines, { pageId: parent.id, q: "the" });
    expect(found).toEqual([{ id: "u_theo", name: "theo Person", image: null }]);
    expect(await listPageReaders(db(), ines, { pageId: parent.id, q: "%" })).toEqual([]);
    expect((await listPeople(db(), theo, { q: "person" })).length).toBe(5);
    await expect(listPeople(db(), claude({ scopes: ["notes"] }))).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});

describe("task index", () => {
  it("keeps items with a member or a date, and follows every write", async () => {
    const outsider = who("u_out", "editor");
    const p = await make(
      mara,
      s.open as string,
      [
        task("plain"),
        task("dated", undefined, "2027-01-15"),
        task("given", ines),
        task("outsider", outsider),
        task("outsider dated", outsider, "2027-01-16"),
      ].join("\n"),
    );
    expect((await rows(p.id)).map((r) => [r.index, r.text, r.assigneeId, r.dueOn])).toEqual([
      [1, "dated", null, "2027-01-15"],
      [2, "given", "u_ines", null],
      [4, "outsider dated", null, "2027-01-16"],
    ]);
    await save(mara, p.id, task("given", ines, "2027-02-01", true));
    expect(await rows(p.id)).toMatchObject([{ index: 0, done: true, dueOn: "2027-02-01" }]);
    const [version] = await db().select().from(pageVersion).where(eq(pageVersion.pageId, p.id));
    await save(mara, p.id, "nothing");
    expect(await rows(p.id)).toEqual([]);
    await restoreVersion(db(), mara, p.id, version?.id as string);
    expect((await rows(p.id)).length).toBe(3);
  });
});

describe("lists", () => {
  it("shows only tasks of readable pages, never memory or other people's notes", async () => {
    const shared = await make(
      mara,
      s.open as string,
      [
        task("later", ines, "2027-03-01"),
        task("soon", ines, "2027-01-02"),
        task("undated", ines),
        task("theirs", lena),
      ].join("\n"),
    );
    await make(mara, s.closed as string, task("hidden", lena));
    const personal = (await ensurePersonalSpace(db(), ines)).id;
    await make(ines, personal, task("own", undefined, "2027-01-01"));
    await createPage(db(), ines, {
      spaceId: personal,
      title: "m",
      markdown: task("memory", ines),
      isMemory: true,
    });

    expect((await listTasks(db(), ines)).map((t) => t.text)).toEqual(["own", "soon", "later", "undated"]);
    expect(await countOpenTasks(db(), ines)).toBe(4);
    expect((await listTasks(db(), lena)).map((t) => t.text)).toEqual(["theirs"]);
    expect((await listTasks(db(), lena, { scope: "all" })).map((t) => t.text).sort()).toEqual(
      ["later", "soon", "theirs", "undated"].sort(),
    );
    expect((await listTasks(db(), jonas, { scope: "all", assigneeId: "u_lena" })).map((t) => t.text)).toEqual(
      ["theirs"],
    );
    // Without the notes scope the private space does not exist.
    const ai = claude({ scopes: ["wiki:read"] });
    expect((await listTasks(db(), ai)).map((t) => t.text)).toEqual(["soon", "later", "undated"]);
    expect((await listTasks(db(), ai))[0]?.canTick).toBe(false);

    await setTaskDone(db(), ines, { pageId: shared.id, index: 1, text: "soon", done: true });
    expect((await listTasks(db(), ines, { done: true })).map((t) => t.text)).toEqual(["soon"]);
    await trashPage(db(), mara, shared.id);
    expect((await listTasks(db(), ines)).map((t) => t.text)).toEqual(["own"]);
  });
});

describe("ticking", () => {
  it("lets editors tick everything and readers only their own item, in the app", async () => {
    const p = await make(mara, s.read as string, [task("mine", theo), task("theirs", lena)].join("\n"));
    const set = (by: Principal, index: number, text: string, done = true) =>
      setTaskDone(db(), by, { pageId: p.id, index, text, done });
    expect((await listTasks(db(), theo, { scope: "all" })).map((t) => ({ [t.text]: t.canTick }))).toEqual(
      expect.arrayContaining([{ mine: true }, { theirs: false }]),
    );
    await expect(set(theo, 1, "theirs")).rejects.toMatchObject({ reason: "task.not_allowed" });
    await expect(set(theo, 7, "x")).rejects.toMatchObject({ reason: "task.not_allowed" });
    await expect(set({ ...theo, via: "api_key", client: "k" }, 0, "mine")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await set(theo, 0, "mine");
    await set(mara, 1, "theirs");
    expect((await rows(p.id)).map((r) => r.done)).toEqual([true, true]);
    await expect(set(mara, 1, "other text")).rejects.toMatchObject({
      code: "CONFLICT",
      reason: "task.changed",
    });
    await expect(set(mara, 5, "theirs")).rejects.toMatchObject({ reason: "task.changed" });
    const hidden = await make(mara, s.closed as string, task("x", lena));
    await expect(
      setTaskDone(db(), lena, { pageId: hidden.id, index: 0, text: "x", done: true }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("is an ordinary edit without noise", async () => {
    const p = await make(mara, s.open as string, [task("a", ines), task("b", ines)].join("\n"));
    await db().insert(pageReview).values({
      pageId: p.id,
      organizationId: ORG,
      ownerId: "u_mara",
      verifiedBy: "u_mara",
      verifiedAt: new Date(),
      verifiedVersion: p.version,
    });
    await db().delete(inboxNotice);
    const events = async () =>
      (await db().select().from(changeEvent).where(eq(changeEvent.pageId, p.id))).map((e) => e.type);
    const before = (await events()).length;
    for (const [by, done] of [
      [ines, true],
      [mara, false],
      [ines, true],
    ] as const)
      await setTaskDone(db(), by, { pageId: p.id, index: 0, text: "a", done });
    const again = await setTaskDone(db(), ines, { pageId: p.id, index: 0, text: "a", done: true });
    expect(again.version).toBe(p.version + 3);
    expect((await db().select().from(pageVersion).where(eq(pageVersion.pageId, p.id))).length).toBe(1);
    expect((await events()).slice(before)).toEqual(["page.updated", "page.updated", "page.updated"]);
    const audits = await db()
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(and(eq(auditLog.targetId, p.id), eq(auditLog.organizationId, ORG)))
      .orderBy(auditLog.createdAt);
    expect(audits.map((a) => a.action).filter((a) => a.startsWith("task."))).toEqual([
      "task.complete",
      "task.reopen",
      "task.complete",
    ]);
    const [review] = await db().select().from(pageReview).where(eq(pageReview.pageId, p.id));
    expect(review?.verifiedVersion).toBe(p.version + 3);
    expect(await kinds(mara)).toEqual([]);
    expect(await kinds(ines)).toEqual([]);
  });

  it("goes through when two people tick at once", async () => {
    const p = await make(mara, s.open as string, [task("a", ines), task("b", lena)].join("\n"));
    await Promise.all([
      setTaskDone(db(), ines, { pageId: p.id, index: 0, text: "a", done: true }),
      setTaskDone(db(), lena, { pageId: p.id, index: 1, text: "b", done: true }),
    ]);
    expect((await rows(p.id)).map((r) => r.done)).toEqual([true, true]);
  });

  it("follows the AI switches", async () => {
    const p = await make(mara, s.open as string, task("a", ines));
    const input = { pageId: p.id, index: 0, text: "a", done: true };
    await expect(setTaskDone(db(), claude({ scopes: ["wiki:read"] }), input)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await setTaskDone(db(), claude(), input);
    const [row] = await db().select().from(page).where(eq(page.id, p.id));
    expect([row?.updatedVia, row?.aiEditedVia]).toEqual(["Claude", null]);
  });
});

describe("notices", () => {
  it("tells newly named people once, as a task or a mention, if they can read the page", async () => {
    const p = await make(mara, s.closed as string, `Hi [@ines](/people/u_ines) and [@lena](/people/u_lena)`);
    expect(await notices(ines)).toMatchObject([
      { kind: "page.mention", link: `/pages/${p.id}`, data: { actor: "mara Person", pageTitle: "Page" } },
    ]);
    expect(await db().select().from(inboxNotice).where(eq(inboxNotice.userId, "u_lena"))).toEqual([]);
    await save(
      mara,
      p.id,
      `Hi [@ines](/people/u_ines)!\n\n${task("do", ines, "2027-01-15")}\n${task("t", theo)}`,
    );
    expect(await notices(ines)).toMatchObject([
      { kind: "task.assigned", data: { dueOn: "2027-01-15" }, count: 1 },
      { kind: "page.mention", count: 1 },
    ]);
    expect(await kinds(theo)).toEqual(["task.assigned"]);
    // Rewording is no news, a second task is.
    await save(mara, p.id, `${task("do it", ines, "2027-01-15")}\n${task("t", theo)}`);
    expect((await notices(ines))[0]).toMatchObject({ kind: "task.assigned", count: 1 });
    await save(mara, p.id, `${task("do it", ines, "2027-01-15")}\n${task("t", theo)}\n${task("more", ines)}`);
    expect((await notices(ines))[0]).toMatchObject({ kind: "task.assigned", count: 2 });
    // Nobody is told about their own doing.
    await save(
      ines,
      p.id,
      `${task("do it", ines)}\n${task("mara", mara, undefined, true)}\n${task("i", ines)}\n${task("j", ines)}`,
    );
    expect((await notices(ines))[0]?.count).toBe(2);
    expect(await kinds(mara)).toEqual(["page.mention"]);
  });

  it("speaks up when a note is published, not for silent copies", async () => {
    const note = await make(mara, (await ensurePersonalSpace(db(), mara)).id, task("a", ines));
    expect(await kinds(ines)).toEqual([]);
    await movePage(db(), mara, note.id, { spaceId: s.open as string, parentId: null });
    expect(await kinds(ines)).toEqual(["task.assigned"]);
    await createPage(db(), mara, { spaceId: s.open as string, markdown: task("a", lena) }, undefined, {
      silent: true,
    });
    expect(await kinds(lena)).toEqual([]);
  });

  it("reports comments to the authors, the thread and the people named", async () => {
    const p = await make(ines, s.closed as string, "x");
    const root = await createComment(db(), theo, { pageId: p.id, body: "Question" });
    expect(await notices(ines)).toMatchObject([{ kind: "comment.new", link: `/pages/${p.id}#comments` }]);
    const reply = await createComment(db(), mara, {
      pageId: p.id,
      parentId: root.id,
      body: "Ask [@ines](/people/u_ines) or [@lena](/people/u_lena)",
    });
    expect(await kinds(theo)).toEqual(["comment.new"]);
    expect((await notices(ines))[0]).toMatchObject({ kind: "page.mention", link: `/pages/${p.id}#comments` });
    expect((await notices(ines)).length).toBe(2);
    expect(await db().select().from(inboxNotice).where(eq(inboxNotice.userId, "u_lena"))).toEqual([]);
    await updateComment(db(), mara, reply.id, {
      body: "Ask [@ines](/people/u_ines) or [@theo](/people/u_theo)",
    });
    expect((await notices(theo))[0]).toMatchObject({ kind: "page.mention", count: 1 });
    expect((await notices(ines))[0]?.count).toBe(1);
  });
});

describe("mail", () => {
  const only = async (person: Principal) => {
    const [row] = await db().select().from(inboxNotice).where(eq(inboxNotice.userId, person.userId));
    return row?.id as string;
  };

  it("names actor and page in the reader's language, nothing else", async () => {
    const p = await make(mara, s.open as string, `${task("SECRET", ines, "2027-01-15")}`, "Move");
    const id = await only(ines);
    expect(await mailNotice(db(), id)).toBe(true);
    expect(sent[0]).toMatchObject({
      to: "u_ines@example.test",
      subject: "mara Person gave you a task in “Move”",
    });
    expect(sent[0]?.text).toContain("January 15, 2027");
    expect(sent[0]?.text).toContain(`/pages/${p.id}`);
    expect(sent[0]?.text).not.toContain("SECRET");
    await db().update(user).set({ locale: null }).where(eq(user.id, "u_ines"));
    await mailNotice(db(), id);
    expect(sent[1]?.subject).toBe("mara Person hat dir eine Aufgabe in „Move“ gegeben");
  });

  it("stays quiet when read, taken back, unreadable or not wanted", async () => {
    const p = await make(mara, s.open as string, `[@ines](/people/u_ines)`);
    let id = await only(ines);
    await setNotificationSettings(db(), ines, { emailNotices: false });
    expect(await getNotificationSettings(db(), ines)).toEqual({ emailNotices: false });
    expect(await mailNotice(db(), id)).toBe(false);
    await setNotificationSettings(db(), ines, { emailNotices: true });
    await save(mara, p.id, "gone");
    expect(await mailNotice(db(), id)).toBe(false);
    await save(mara, p.id, `[@ines](/people/u_ines)`);
    id = await only(ines);
    await setPageRestrictions(db(), mara, p.id, { view: [{ type: "user", id: "u_theo" }], edit: [] });
    expect(await mailNotice(db(), id)).toBe(false);
    await setPageRestrictions(db(), mara, p.id, { view: [], edit: [] });
    await markNoticesRead(db(), ines, id);
    expect(await mailNotice(db(), id)).toBe(false);
    expect(sent).toEqual([]);
    expect((await db().select().from(memberSettings).where(eq(memberSettings.userId, "u_ines"))).length).toBe(
      1,
    );
    await expect(getNotificationSettings(db(), claude())).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("own tasks", () => {
  it("collects them in one private note", async () => {
    const add = (text: string, due?: { day: string; label: string }) =>
      addOwnTask(db(), ines, { text, due, noteTitle: "My tasks" });
    const [first, second] = [
      await add("Call  the vet"),
      await add("Pay rent", { day: "2027-02-01", label: "1 Feb 2027" }),
    ];
    expect(second.pageId).toBe(first.pageId);
    const tasks = await listTasks(db(), ines);
    expect(tasks.map(({ text, dueOn, isPrivate }) => ({ text, dueOn, isPrivate }))).toEqual([
      { text: "Pay rent", dueOn: "2027-02-01", isPrivate: true },
      { text: "Call the vet", dueOn: null, isPrivate: true },
    ]);
    expect(await listTasks(db(), mara, { scope: "all" })).toEqual([]);
    // Several at once: none is lost.
    await Promise.all([add("a"), add("b")]);
    expect(await countOpenTasks(db(), ines)).toBe(4);
    await trashPage(db(), ines, first.pageId);
    expect((await add("Fresh start")).pageId).not.toBe(first.pageId);
    await expect(addOwnTask(db(), claude(), { text: "x", noteTitle: "My tasks" })).rejects.toMatchObject({
      reason: "api.browser_only",
    });
  });
});
