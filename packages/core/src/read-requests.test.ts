/* Read confirmations: who may ask, who is asked, versions, reminders, lost access and tenants. */
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import {
  auditLog,
  inboxNotice,
  member,
  organization,
  pageReadRequest,
  user,
  workspaceSettings,
} from "@octavo/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { pageAccessFor } from "./access.ts";
import { csvFile } from "./csv.ts";
import { duplicatePage } from "./duplicate.ts";
import { createGroup, setGroupMember } from "./groups.ts";
import { createPage, getPage, trashPage, updatePage } from "./pages.ts";
import { ALL_SCOPES, type Principal, type WorkspaceRole } from "./principal.ts";
import {
  askToRead,
  confirmRead,
  myOpenReadRequests,
  pageReadState,
  readRequestPeople,
  REMIND_AFTER_MS,
  remindToRead,
  removeReadRequest,
  renewReadRequest,
} from "./read-requests.ts";
import { pageReaders } from "./people.ts";
import { setPageRestrictions } from "./restrictions.ts";
import { createSpace, ensurePersonalSpace, setSpaceGrant } from "./spaces.ts";

const ORG = "org_read";
const OTHER = "org_elsewhere";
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
const PEOPLE = [mara, jonas, ines, lena, theo];
const person = (id: string) => ({ type: "user" as const, id });

let open = "";
let team = "";
let policy = { id: "", version: 1 };

const noticesOf = (userId: string, pageId = policy.id) =>
  db()
    .select()
    .from(inboxNotice)
    .where(and(eq(inboxNotice.userId, userId), eq(inboxNotice.key, `read.requested:${pageId}`)));
const audited = async (action: string) =>
  (await db().select().from(auditLog).where(eq(auditLog.action, action))).filter(
    (a) => a.targetId === policy.id,
  );
const edit = async () => {
  const current = await getPage(db(), ines, policy.id);
  policy = await updatePage(db(), ines, policy.id, { version: current.version, title: `${current.title}!` });
};

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const createdAt = new Date();
  for (const id of [ORG, OTHER])
    await db().insert(organization).values({ id, name: id, slug: id, createdAt });
  for (const u of [...PEOPLE, eve]) {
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
  open = (await createSpace(db(), mara, { name: "Open" })).id;
  team = (await createGroup(db(), jonas, { name: "Team", memberIds: ["u_ines", "u_lena", "u_theo"] })).id;
}, 60_000);

beforeEach(async () => {
  policy = await createPage(db(), ines, { spaceId: open, title: "Policy", markdown: "Lock your screen." });
});

afterAll(async () => {
  await handle?.close();
});

describe("page readers", () => {
  it("match what each person can open", async () => {
    const space = await createSpace(db(), ines, { name: "Closed", defaultAccess: "none" });
    await setSpaceGrant(db(), ines, space.id, { subjectType: "group", subjectId: team, level: "read" });
    const parent = await createPage(db(), ines, { spaceId: space.id, title: "Parent" });
    const child = await createPage(db(), ines, { spaceId: space.id, title: "Child", parentId: parent.id });
    const compare = async () => {
      for (const id of [parent.id, child.id, policy.id]) {
        const expected = [];
        for (const p of PEOPLE) if (await pageAccessFor(db(), p, id)) expected.push(p.userId);
        expect((await pageReaders(db(), ORG, id)).map((r) => r.id).sort()).toEqual(expected.sort());
      }
    };
    await compare();
    await setPageRestrictions(db(), ines, parent.id, { view: [person("u_lena")], edit: [] });
    await compare();
    await setPageRestrictions(db(), ines, child.id, { view: [{ type: "group", id: team }], edit: [] });
    await compare();
    const mine = await ensurePersonalSpace(db(), ines);
    const note = await createPage(db(), ines, { spaceId: mine.id, title: "Note" });
    expect((await pageReaders(db(), ORG, note.id)).map((r) => r.id)).toEqual(["u_ines"]);
    expect(await pageReaders(db(), OTHER, policy.id)).toEqual([]);
  });
});

describe("asking", () => {
  it("resolves groups when asked, skips the asker and notifies everyone else", async () => {
    const result = await askToRead(db(), ines, policy.id, {
      subjects: [{ type: "group", id: team }, person("u_theo")],
      dueOn: "2027-02-01",
    });
    expect(result).toEqual({ asked: 2, cannotRead: [] });
    expect((await noticesOf("u_theo"))[0]?.data).toMatchObject({ actor: "ines", dueOn: "2027-02-01" });
    expect(await noticesOf("u_ines")).toEqual([]);
    // Joining the group later does not add anyone.
    await setGroupMember(db(), jonas, team, { userId: "u_jonas", member: true });
    expect((await pageReadState(db(), jonas, policy.id)).mine).toBeNull();
    await setGroupMember(db(), jonas, team, { userId: "u_jonas", member: false });
    // Asking again only adds the new ones, keeps the due day and does not notify the others twice.
    expect(
      await askToRead(db(), ines, policy.id, { subjects: [person("u_ines"), person("u_theo")] }),
    ).toEqual({ asked: 1, cannotRead: [] });
    expect((await noticesOf("u_theo"))[0]?.count).toBe(1);
    const state = await pageReadState(db(), ines, policy.id);
    expect(state.mine).toMatchObject({ dueOn: "2027-02-01", confirmedAt: null });
    expect(state.progress).toMatchObject({ confirmed: 0, total: 3, changedSince: false });
    expect(await audited("read_request.create")).toHaveLength(1);
    expect(await audited("read_request.update")).toHaveLength(1);
  });

  it("asks everyone who can read the page, and names those who cannot", async () => {
    await setPageRestrictions(db(), mara, policy.id, { view: [{ type: "group", id: team }], edit: [] });
    const result = await askToRead(db(), ines, policy.id, { subjects: [person("u_jonas")], everyone: true });
    expect(result).toEqual({ asked: 3, cannotRead: [{ userId: "u_jonas", name: "jonas" }] });
    expect(await noticesOf("u_jonas")).toEqual([]);
    await expect(askToRead(db(), ines, policy.id, { subjects: [person("u_jonas")] })).rejects.toMatchObject({
      reason: "read_request.nobody",
    });
  });

  it("is for people who can edit the page, in shared spaces of this workspace", async () => {
    const ask = (p: Principal, id = policy.id) => askToRead(db(), p, id, { subjects: [person("u_mara")] });
    await expect(ask(theo)).rejects.toMatchObject({ reason: "read_request.not_allowed" });
    await expect(ask(eve)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(askToRead(db(), ines, policy.id, { subjects: [person("u_eve")] })).rejects.toMatchObject({
      reason: "subject.person_unknown",
    });
    const mine = await ensurePersonalSpace(db(), ines);
    const note = await createPage(db(), ines, { spaceId: mine.id, title: "Note" });
    await expect(ask(ines, note.id)).rejects.toMatchObject({ reason: "read_request.private_note" });
    await expect(ask(mara, note.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await pageReadState(db(), ines, note.id)).canAsk).toBe(false);
    await ask(ines);
    expect(await pageReadState(db(), theo, policy.id)).toEqual({ canAsk: false, mine: null, progress: null });
    for (const call of [readRequestPeople, remindToRead, removeReadRequest]) {
      await expect(call(db(), theo, policy.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(call(db(), eve, policy.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
  });
});

describe("confirming", () => {
  it("counts for oneself, once, in the browser, for the current version", async () => {
    await askToRead(db(), ines, policy.id, { subjects: [person("u_theo"), person("u_lena")] });
    const { version } = policy;
    await expect(confirmRead(db(), jonas, policy.id, { version })).rejects.toMatchObject({
      reason: "read_request.not_asked",
    });
    await expect(
      confirmRead(db(), { ...theo, via: "oauth", client: "Claude" }, policy.id, { version }),
    ).rejects.toMatchObject({ reason: "api.browser_only" });
    await expect(confirmRead(db(), theo, policy.id, { version: version + 1 })).rejects.toMatchObject({
      reason: "read_request.outdated",
    });
    const first = await confirmRead(db(), theo, policy.id, { version });
    expect(await confirmRead(db(), theo, policy.id, { version })).toEqual(first);
    expect((await noticesOf("u_theo"))[0]?.readAt).not.toBeNull();
    expect(await audited("read_request.confirm")).toMatchObject([
      { actorId: "u_theo", metadata: { version } },
    ]);
    const { people, ...progress } = await readRequestPeople(db(), ines, policy.id);
    expect(progress).toMatchObject({ confirmed: 1, total: 2 });
    expect(people.map((p) => [p.name, Boolean(p.confirmedAt)])).toEqual([
      ["lena", false],
      ["theo", true],
    ]);
  });

  it("starts over when asked again after a change", async () => {
    await askToRead(db(), ines, policy.id, { subjects: [person("u_theo")] });
    const { version } = policy;
    await expect(renewReadRequest(db(), ines, policy.id)).rejects.toMatchObject({
      reason: "read_request.unchanged",
    });
    await confirmRead(db(), theo, policy.id, { version });
    await edit();
    // A change alone does not void confirmations.
    expect(await pageReadState(db(), ines, policy.id)).toMatchObject({
      progress: { confirmed: 1, changedSince: true },
    });
    expect(await renewReadRequest(db(), ines, policy.id)).toEqual({ asked: 1 });
    expect((await pageReadState(db(), theo, policy.id)).mine).toMatchObject({
      version: policy.version,
      confirmedAt: null,
    });
    expect((await noticesOf("u_theo"))[0]?.readAt).toBeNull();
    await expect(confirmRead(db(), theo, policy.id, { version })).rejects.toMatchObject({
      reason: "read_request.outdated",
    });
    const [asked] = (await readRequestPeople(db(), ines, policy.id)).people;
    expect(asked?.confirmedAt).toBeNull();
    expect(asked?.confirmedBefore).toBeInstanceOf(Date);
    await confirmRead(db(), theo, policy.id, { version: policy.version });
    expect(await pageReadState(db(), ines, policy.id)).toMatchObject({
      progress: { confirmed: 1, changedSince: false },
    });
  });
});

describe("reminders and lost access", () => {
  it("reminds open people at most once a day", async () => {
    await askToRead(db(), ines, policy.id, { subjects: [person("u_theo"), person("u_lena")] });
    await confirmRead(db(), lena, policy.id, { version: policy.version });
    await expect(remindToRead(db(), ines, policy.id)).rejects.toMatchObject({
      reason: "read_request.reminded_today",
    });
    const later = new Date(Date.now() + REMIND_AFTER_MS + 1000);
    expect(await remindToRead(db(), ines, policy.id, undefined, later)).toEqual({ reminded: 1 });
    expect((await noticesOf("u_theo"))[0]?.count).toBe(2);
    expect((await noticesOf("u_lena"))[0]?.count).toBe(1);
    await expect(remindToRead(db(), ines, policy.id, undefined, later)).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("drops people who lost access, and keeps what they confirmed", async () => {
    await askToRead(db(), ines, policy.id, {
      subjects: [person("u_theo"), person("u_lena"), person("u_jonas")],
    });
    await confirmRead(db(), lena, policy.id, { version: policy.version });
    await setPageRestrictions(db(), mara, policy.id, { view: [person("u_ines")], edit: [] });
    await expect(pageReadState(db(), theo, policy.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(confirmRead(db(), theo, policy.id, { version: policy.version })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect((await myOpenReadRequests(db(), theo)).items.map((i) => i.pageId)).not.toContain(policy.id);
    const { people, ...progress } = await readRequestPeople(db(), ines, policy.id);
    expect(progress).toMatchObject({ confirmed: 1, total: 1 });
    expect(people.find((p) => p.userId === "u_theo")).toMatchObject({ canRead: false, confirmedAt: null });
    const later = new Date(Date.now() + REMIND_AFTER_MS + 1000);
    expect(await remindToRead(db(), ines, policy.id, undefined, later)).toEqual({ reminded: 0 });
  });

  it("lists my open pages by urgency until they are confirmed, trashed or no longer asked", async () => {
    const open_ = async () => (await myOpenReadRequests(db(), mara, 50)).items.map((i) => i.pageId);
    const urgent = await createPage(db(), ines, { spaceId: open, title: "Urgent" });
    const gone = await createPage(db(), ines, { spaceId: open, title: "Gone" });
    await askToRead(db(), ines, policy.id, { subjects: [person("u_mara")] });
    await askToRead(db(), ines, urgent.id, { subjects: [person("u_mara")], dueOn: "2027-01-02" });
    await askToRead(db(), ines, gone.id, { subjects: [person("u_mara")] });
    await trashPage(db(), ines, gone.id);
    const mine = await myOpenReadRequests(db(), mara, 1);
    expect(mine.items).toMatchObject([{ pageId: urgent.id, dueOn: "2027-01-02", requestedByName: "ines" }]);
    expect(mine.total).toBeGreaterThanOrEqual(2);
    expect(await open_()).toContain(policy.id);
    expect(await open_()).not.toContain(gone.id);
    await confirmRead(db(), mara, urgent.id, { version: urgent.version });
    await removeReadRequest(db(), ines, policy.id);
    expect(await open_()).not.toContain(urgent.id);
    expect(await open_()).not.toContain(policy.id);
    expect(await noticesOf("u_mara")).toEqual([]);
    expect(await audited("read_request.remove")).toHaveLength(1);
    expect((await myOpenReadRequests(db(), eve)).items).toEqual([]);
  });

  it("is not copied with the page", async () => {
    await askToRead(db(), ines, policy.id, { subjects: [person("u_theo")] });
    const storage = {
      kind: "fs" as const,
      put: async () => undefined,
      get: async () => null,
      delete: async () => undefined,
    };
    const { page: copy } = await duplicatePage(db(), storage, ines, policy.id);
    expect(await db().select().from(pageReadRequest).where(eq(pageReadRequest.pageId, copy.id))).toEqual([]);
  });
});

describe("csv", () => {
  it("quotes cells and defuses formulas", () => {
    expect(
      csvFile([
        ["Name", "Note"],
        ['=HYPERLINK("x")', "a, b"],
        ["-1", null],
      ]),
    ).toBe('\uFEFF"Name","Note"\r\n"\'=HYPERLINK(""x"")","a, b"\r\n"\'-1",""\r\n');
  });
});
