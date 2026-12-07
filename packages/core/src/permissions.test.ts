/*
 * The permission matrix end to end, on a real (in-memory) database: space levels and caps, groups, default
 * access, owners and admins, page restrictions with inheritance and moves, every read path that must not
 * leak a restricted page, AI per space and per credential, and scope-limited credentials.
 */
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { changeEvent, job, member, organization, user, webhook, workspaceSettings } from "@octavo/db/schema";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { accessibleSpaceIds, restrictedPageIds } from "./access.ts";
import { listActivity } from "./activity.ts";
import { listChanges, recordChange } from "./changes.ts";
import { createComment, listComments } from "./comments.ts";
import { createGroup, deleteGroup, setGroupMember } from "./groups.ts";
import { linksOf } from "./links.ts";
import {
  changedSince,
  createPage,
  deletePage,
  getPage,
  listVersions,
  movePage,
  pageTree,
  recentlyUpdated,
  trashPage,
  updatePage,
} from "./pages.ts";
import { ALL_SCOPES, type Principal, type Scope, type WorkspaceRole } from "./principal.ts";
import { proposeChange } from "./proposals.ts";
import { getPageRestrictions, setPageRestrictions } from "./restrictions.ts";
import { configureEmbeddings, type EmbeddingProvider } from "./search/embeddings.ts";
import { searchPages, suggestPages } from "./search/index.ts";
import { processSearchJobs } from "./search/indexer.ts";
import { ensureSearchIndexes } from "./search/setup.ts";
import { createSpace, getSpace, listSpaces, setSpaceGrant, updateSpace } from "./spaces.ts";
import { createWebhook } from "./webhooks.ts";
import { resolveWikiLinks } from "./wikilinks.ts";

const ORG = "org_matrix";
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
/** Ines's AI client. */
const claude = (extra: Partial<Principal> = {}) =>
  who("u_ines", "editor", {
    via: "oauth",
    scopes: ["wiki:read", "wiki:write", "notes"] satisfies Scope[],
    client: "Claude",
    actorLabel: "Claude for Ines",
    ...extra,
  });

/** Same vector for every text: the vector lane returns every chunk the caller may see. */
const DIMS = 4;
const constantEmbedder: EmbeddingProvider = {
  name: "fake",
  model: "fake-model",
  dimensions: DIMS,
  embed: async (texts) => texts.map(() => [1, 0, 0, 0]),
};

const s: Record<string, string> = {};
const p: Record<string, string> = {};
let peopleTeam = "";
let leadership = "";

const notFound = { code: "NOT_FOUND" };
const forbidden = { code: "FORBIDDEN" };

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  await ensureSearchIndexes(db(), { dimensions: DIMS });
  configureEmbeddings({ name: "fake", model: "fake-model", dimensions: DIMS }, () => constantEmbedder);
  const now = new Date();
  await db().insert(organization).values({ id: ORG, name: "Matrix", slug: "matrix", createdAt: now });
  for (const u of [mara, jonas, ines, lena, theo]) {
    await db()
      .insert(user)
      .values({ id: u.userId, name: u.userId.slice(2), email: `${u.userId}@example.test` });
    await db()
      .insert(member)
      .values({ id: `m_${u.userId}`, organizationId: ORG, userId: u.userId, role: u.role, createdAt: now });
  }
  await db()
    .insert(workspaceSettings)
    .values({ organizationId: ORG, aiWriteEnabled: true, aiWriteReview: false });

  leadership = (await createGroup(db(), jonas, { name: "Leadership", memberIds: ["u_mara", "u_jonas"] })).id;
  peopleTeam = (await createGroup(db(), jonas, { name: "People team", memberIds: ["u_ines"] })).id;

  const space = async (key: string, input: Parameters<typeof createSpace>[2], by = mara) =>
    (s[key] = (await createSpace(db(), by, input)).id);
  await space("open", { name: "Open" });
  await space("read", { name: "Playbook", defaultAccess: "read" });
  await setSpaceGrant(db(), mara, s.read as string, {
    subjectType: "group",
    subjectId: leadership,
    level: "edit",
  });
  await space("closed", { name: "People", defaultAccess: "none" });
  await setSpaceGrant(db(), mara, s.closed as string, {
    subjectType: "group",
    subjectId: peopleTeam,
    level: "edit",
  });
  await setSpaceGrant(db(), mara, s.closed as string, {
    subjectType: "user",
    subjectId: "u_theo",
    level: "manage",
  });
  await space("aiOff", { name: "Secrets", aiAccess: "off" });
  await space("aiRead", { name: "Reference", aiAccess: "read" });
  await space("aiPropose", { name: "Policies", aiAccess: "propose" });

  const page = async (key: string, spaceKey: string, title: string, markdown: string, parent?: string) =>
    (p[key] = (
      await createPage(db(), mara, {
        spaceId: s[spaceKey] as string,
        title,
        markdown,
        ...(parent ? { parentId: p[parent] } : {}),
      })
    ).id);
  await page("handbook", "open", "Handbook", "How we work.");
  await page("salary", "open", "Salary bands", "Zanzibar salary bands for every role.", "handbook");
  await page("band", "open", "Band B2", "Zanzibar band B2 ranges.", "salary");
  await page("public", "open", "Holidays", "Days off. See [[Salary bands]] for pay.");
  await updatePage(db(), mara, p.salary as string, {
    version: 1,
    markdown: "Zanzibar salary bands. [[Holidays]]",
  });
  await page("runbook", "open", "Runbook", "Restart the robots.");
  await page("secret", "aiOff", "Vault codes", "Zanzibar vault codes.");
  await page("reference", "aiRead", "Glossary", "Terms.");
  await page("policy", "aiPropose", "Travel policy", "Book trains.");
  await page("playbook", "read", "Pitch", "Our pitch.");

  // Mara keeps the salary bands to the people team, and the runbook to Lena (both lists then name her too).
  await setPageRestrictions(db(), mara, p.salary as string, {
    view: [{ type: "group", id: peopleTeam }],
    edit: [],
  });
  await setPageRestrictions(db(), mara, p.runbook as string, {
    view: [],
    edit: [{ type: "user", id: "u_lena" }],
  });
  while ((await processSearchJobs(db(), 50)) > 0);
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("space levels", () => {
  const levels = async (principal: Principal) =>
    Object.fromEntries(
      (await listSpaces(db(), principal)).map((x) => [Object.keys(s).find((k) => s[k] === x.id), x.access]),
    );

  it("take the highest of default and grants, capped by the workspace role", async () => {
    expect(await levels(ines)).toEqual({
      open: "edit",
      read: "read",
      closed: "edit",
      aiOff: "edit",
      aiRead: "edit",
      aiPropose: "edit",
    });
    // Viewers stop at comment, even with a manage grant.
    expect(await levels(theo)).toMatchObject({ open: "comment", read: "read", closed: "comment" });
    // Admins have no implicit access; Jonas edits the playbook through Leadership.
    expect(await levels(jonas)).toMatchObject({ open: "edit", read: "edit" });
    expect((await levels(jonas)).closed).toBeUndefined();
    expect(await levels(lena)).toMatchObject({ read: "read" });
    expect((await levels(lena)).closed).toBeUndefined();
    // Owners manage everything.
    expect(Object.values(await levels(mara)).every((l) => l === "manage")).toBe(true);
  });

  it("expose what the caller may do", async () => {
    const playbook = await getSpace(db(), theo, { id: s.read as string });
    expect(playbook).toMatchObject({ access: "read", role: "viewer", canComment: false, canEdit: false });
    const open = await getSpace(db(), theo, { id: s.open as string });
    expect(open).toMatchObject({ access: "comment", canComment: true, canEdit: false, canManage: false });
    expect(await getSpace(db(), mara, { id: s.closed as string })).toMatchObject({
      visibility: "private",
      defaultAccess: "none",
      canManage: true,
    });
    await expect(createPage(db(), theo, { spaceId: s.open as string, title: "x" })).rejects.toMatchObject(
      forbidden,
    );
    await expect(createPage(db(), ines, { spaceId: s.read as string, title: "x" })).rejects.toMatchObject(
      forbidden,
    );
    await expect(updateSpace(db(), ines, s.closed as string, { name: "x" })).rejects.toMatchObject(forbidden);
  });

  it("follow group membership, and deleting a group removes its grants", async () => {
    await setGroupMember(db(), jonas, peopleTeam, { userId: "u_lena", member: true });
    expect(await accessibleSpaceIds(db(), lena)).toContain(s.closed);
    await setGroupMember(db(), jonas, peopleTeam, { userId: "u_lena", member: false });
    expect(await accessibleSpaceIds(db(), lena)).not.toContain(s.closed);

    const temp = await createGroup(db(), jonas, { name: "Temps", memberIds: ["u_lena"] });
    await setSpaceGrant(db(), mara, s.closed as string, {
      subjectType: "group",
      subjectId: temp.id,
      level: "read",
    });
    expect(await accessibleSpaceIds(db(), lena)).toContain(s.closed);
    await deleteGroup(db(), jonas, temp.id);
    expect(await accessibleSpaceIds(db(), lena)).not.toContain(s.closed);
    // Only owners and admins manage groups.
    await expect(createGroup(db(), ines, { name: "Mine" })).rejects.toMatchObject(forbidden);
  });

  it("refuse to delete a group that alone opens a restricted page", async () => {
    const auditors = await createGroup(db(), jonas, { name: "Auditors", memberIds: ["u_mara"] });
    const board = await createPage(db(), mara, { spaceId: s.open as string, title: "Board notes" });
    // Mara is covered through the group, so she is not added by name.
    await setPageRestrictions(db(), mara, board.id, { view: [{ type: "group", id: auditors.id }], edit: [] });
    await expect(deleteGroup(db(), jonas, auditors.id)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(getPage(db(), ines, board.id)).rejects.toMatchObject(notFound);
  });
});

describe("page restrictions", () => {
  it("hide a page and its subpages from everyone they do not name; owners always pass", async () => {
    for (const reader of [lena, theo, jonas]) {
      await expect(getPage(db(), reader, p.salary as string)).rejects.toMatchObject(notFound);
      await expect(getPage(db(), reader, p.band as string)).rejects.toMatchObject(notFound);
    }
    const band = await getPage(db(), ines, p.band as string);
    expect(band.breadcrumb.map((b) => b.title)).toEqual(["Handbook", "Salary bands"]);
    expect(band.restricted).toBe(true);
    expect((await getPage(db(), mara, p.band as string)).id).toBe(p.band);
    expect((await getPage(db(), lena, p.handbook as string)).restricted).toBe(false);
  });

  it("leave hidden pages out of trees and counts", async () => {
    const ids = (await pageTree(db(), lena, s.open as string)).map((x) => x.id);
    expect(ids).toContain(p.handbook);
    expect(ids).not.toContain(p.salary);
    expect(ids).not.toContain(p.band);
    const counts = async (principal: Principal) =>
      (await getSpace(db(), principal, { id: s.open as string })).pageCount;
    expect((await counts(ines)) - (await counts(lena))).toBe(2);
    const own = (await pageTree(db(), ines, s.open as string)).find((x) => x.id === p.salary);
    expect(own?.restricted).toBe(true);
  });

  it("limit editing without hiding the page", async () => {
    const runbook = await getPage(db(), ines, p.runbook as string);
    expect(runbook).toMatchObject({ canEdit: false, restricted: true, canRestrict: false });
    await expect(
      updatePage(db(), ines, p.runbook as string, { version: runbook.version, title: "Mine" }),
    ).rejects.toMatchObject(forbidden);
    const forLena = await getPage(db(), lena, p.runbook as string);
    expect(forLena).toMatchObject({ canEdit: true, canRestrict: true });
    await updatePage(db(), lena, p.runbook as string, { version: forLena.version, title: "Runbook v2" });
    // Whoever set it is on the list, so Mara cannot lock herself out (she is the owner anyway).
    const lists = await getPageRestrictions(db(), lena, p.runbook as string);
    expect(lists.edit.map((x) => x.id).sort()).toEqual(["u_lena", "u_mara"]);
  });

  it("can be changed by space managers and listed editors only", async () => {
    await expect(
      setPageRestrictions(db(), lena, p.handbook as string, {
        view: [{ type: "user", id: "u_lena" }],
        edit: [],
      }),
    ).rejects.toMatchObject(forbidden);
    const restrictions = await getPageRestrictions(db(), ines, p.band as string);
    expect(restrictions.inherited.map((i) => i.title)).toEqual(["Salary bands"]);
    expect(restrictions.inherited[0]?.view.map((x) => x.name).sort()).toEqual(["People team", "mara"]);
  });

  it("move with the page; inherited ones follow the new parents", async () => {
    // Out from under the salary bands: visible again (it has no restrictions of its own).
    await movePage(db(), ines, p.band as string, { parentId: null });
    expect((await getPage(db(), lena, p.band as string)).id).toBe(p.band);
    // Under them: the public page disappears for Lena.
    await movePage(db(), ines, p.public as string, { parentId: p.salary as string });
    await expect(getPage(db(), lena, p.public as string)).rejects.toMatchObject(notFound);
    await movePage(db(), ines, p.public as string, { parentId: null });
    await movePage(db(), ines, p.band as string, { parentId: p.salary as string });
    await expect(getPage(db(), lena, p.band as string)).rejects.toMatchObject(notFound);
    // Nobody adds pages below a page they cannot see or edit.
    await expect(
      createPage(db(), lena, { spaceId: s.open as string, parentId: p.salary as string, title: "x" }),
    ).rejects.toMatchObject({ code: "INVALID" });
    await expect(
      createPage(db(), ines, { spaceId: s.open as string, parentId: p.runbook as string, title: "x" }),
    ).rejects.toMatchObject(forbidden);
  });

  it("protect restricted subpages from being trashed by someone they are hidden from", async () => {
    await expect(trashPage(db(), lena, p.handbook as string)).rejects.toMatchObject(forbidden);
  });
});

describe("read paths do not leak restricted pages", () => {
  it("search: keyword, vector, suggestions and counts", async () => {
    const titles = async (principal: Principal) =>
      (await searchPages(db(), principal, { query: "zanzibar salary bands", rerank: false })).map(
        (h) => h.page.id,
      );
    expect(await titles(ines)).toEqual(expect.arrayContaining([p.salary, p.band]));
    const forLena = await titles(lena);
    expect(forLena).not.toContain(p.salary);
    expect(forLena).not.toContain(p.band);
    const suggested = (await suggestPages(db(), lena, { query: "salary" })).map((x) => x.id);
    expect(suggested).not.toContain(p.salary);
    expect((await suggestPages(db(), ines, { query: "salary" })).map((x) => x.id)).toContain(p.salary);
  });

  it("links, backlinks and wiki links", async () => {
    const holidays = await linksOf(db(), lena, p.public as string);
    expect([...holidays.outgoing, ...holidays.backlinks].map((l) => l.id)).not.toContain(p.salary);
    const forInes = await linksOf(db(), ines, p.public as string);
    expect(forInes.outgoing.map((l) => l.id)).toContain(p.salary);
    expect(forInes.backlinks.map((l) => l.id)).toContain(p.salary);
    expect((await resolveWikiLinks(db(), lena, "[[Salary bands]]")).links[0]?.pageId).toBeNull();
    expect((await resolveWikiLinks(db(), ines, "[[Salary bands]]")).links[0]?.pageId).toBe(p.salary);
  });

  it("listings, versions, comments and activity", async () => {
    const since = new Date(Date.now() - 3_600_000);
    for (const list of [await recentlyUpdated(db(), lena, 50), await changedSince(db(), lena, since, 100)]) {
      expect(list.map((x) => x.id)).not.toContain(p.salary);
    }
    expect((await changedSince(db(), ines, since, 100)).map((x) => x.id)).toContain(p.salary);
    await expect(listVersions(db(), lena, p.salary as string)).rejects.toMatchObject(notFound);
    await createComment(db(), ines, { pageId: p.salary as string, body: "Check B3" });
    await expect(listComments(db(), lena, p.salary as string)).rejects.toMatchObject(notFound);
    const activity = await listActivity(db(), lena, { limit: 100 });
    expect(activity.map((a) => a.page.id)).not.toContain(p.salary);
    expect((await listActivity(db(), ines, { limit: 100 })).map((a) => a.page.id)).toContain(p.salary);
  });

  it("the change feed: hidden pages drop out, a restriction change comes as a hint", async () => {
    const lenaFeed = await listChanges(db(), lena, { limit: 500 });
    const leaked = lenaFeed.events.filter((e) => e.pageId === p.salary && e.type !== "page.access_changed");
    expect(leaked).toEqual([]);
    const hint = lenaFeed.events.find((e) => e.type === "page.access_changed" && e.pageId === p.salary);
    expect(hint?.actor).toEqual({ type: "hidden", label: "" });
    const inesFeed = await listChanges(db(), ines, { limit: 500 });
    expect(inesFeed.events.some((e) => e.type === "page.created" && e.pageId === p.salary)).toBe(true);
  });

  it("deleting a restricted page leaves no trace of it in the feed or webhooks", async () => {
    const archive = await createPage(db(), mara, { spaceId: s.open as string, title: "Archive" });
    const payroll = await createPage(db(), mara, {
      spaceId: s.open as string,
      parentId: archive.id,
      title: "Payroll",
    });
    const run = await createPage(db(), mara, {
      spaceId: s.open as string,
      parentId: payroll.id,
      title: "Run",
    });
    await setPageRestrictions(db(), mara, payroll.id, { view: [{ type: "user", id: "u_mara" }], edit: [] });
    await db().delete(job);
    // Created by the owner, so the restricted pages' trash events are queued for it at first.
    await createWebhook(db(), mara, { url: "https://hooks.example.com/del" }, undefined, async () => [
      "93.184.216.34",
    ]);
    await trashPage(db(), mara, archive.id);
    await deletePage(db(), mara, archive.id);
    const secret = [payroll.id, run.id];
    for (const reader of [lena, ines, mara]) {
      const events = (await listChanges(db(), reader, { limit: 1000 })).events;
      expect(events.filter((e) => e.pageId && secret.includes(e.pageId))).toEqual([]);
      expect(events.some((e) => e.type === "page.deleted" && e.pageId === archive.id)).toBe(true);
    }
    // Queued deliveries now only find events about the archive page; the rest are gone.
    const jobs = await db().select({ payload: job.payload }).from(job).where(eq(job.kind, "webhook.deliver"));
    const seqs = jobs.map((j) => (j.payload as { seq: number }).seq);
    const queued = await db()
      .select({ pageId: changeEvent.pageId })
      .from(changeEvent)
      .where(inArray(changeEvent.seq, seqs));
    expect(new Set(queued.map((e) => e.pageId))).toEqual(new Set([archive.id]));
    await db().delete(webhook);
  });

  it("webhooks follow the creator's access", async () => {
    await db().delete(job);
    await createWebhook(db(), jonas, { url: "https://hooks.example.com/x" }, undefined, async () => [
      "93.184.216.34",
    ]);
    await recordChange(db(), ines, {
      type: "page.updated",
      space: { id: s.open as string, kind: "standard" },
      pageIds: [p.salary as string, p.public as string],
    });
    const jobs = await db().select({ payload: job.payload }).from(job).where(eq(job.kind, "webhook.deliver"));
    expect(jobs).toHaveLength(1);
    expect(await restrictedPageIds(db(), jonas, [p.salary as string, p.public as string])).toEqual(
      new Set([p.salary]),
    );
  });
});

describe("AI per space and per credential", () => {
  it("spaces with AI access off do not exist for AI clients, with a reason when asked for directly", async () => {
    const ids = (await listSpaces(db(), claude())).map((x) => x.id);
    expect(ids).not.toContain(s.aiOff);
    expect(ids).toContain(s.aiRead);
    await expect(getPage(db(), claude(), p.secret as string)).rejects.toMatchObject({
      code: "FORBIDDEN",
      details: { reason: "spaceAiOff" },
    });
    const hits = await searchPages(db(), claude(), { query: "zanzibar", rerank: false });
    expect(hits.map((h) => h.page.id)).not.toContain(p.secret);
    // Restrictions apply to AI clients like to their person.
    expect(hits.map((h) => h.page.id)).toContain(p.salary);
    expect((await getPage(db(), ines, p.secret as string)).id).toBe(p.secret);
  });

  it("read lets AI read but never write; propose turns every write into a proposal", async () => {
    expect((await getPage(db(), claude(), p.reference as string)).id).toBe(p.reference);
    await expect(
      createPage(db(), claude(), { spaceId: s.aiRead as string, title: "AI page" }),
    ).rejects.toMatchObject({ details: { reason: "spaceReadOnly" } });
    await expect(
      proposeChange(db(), claude(), {
        kind: "page.create",
        payload: { spaceId: s.aiRead, title: "AI page", markdown: "x" },
      }),
    ).rejects.toMatchObject({ details: { reason: "spaceReadOnly" } });
    await expect(
      createPage(db(), claude(), { spaceId: s.aiPropose as string, title: "AI page" }),
    ).rejects.toMatchObject({ details: { reason: "reviewRequired" } });
    const proposal = await proposeChange(db(), claude(), {
      kind: "page.create",
      payload: { spaceId: s.aiPropose, title: "AI page", markdown: "x" },
    });
    expect(proposal.status).toBe("pending");
    // The workspace does not want review: the open space takes the write directly.
    expect(
      (await createPage(db(), claude(), { spaceId: s.open as string, title: "AI page" })).id,
    ).toBeTruthy();
    // People are not limited by the AI settings.
    expect((await createPage(db(), ines, { spaceId: s.aiRead as string, title: "Mine" })).id).toBeTruthy();
  });

  it("a credential limited to some spaces sees only those (and the private notes)", async () => {
    const limited = claude({ spaceIds: [s.open as string] });
    const spaces = await listSpaces(db(), limited);
    expect(spaces.filter((x) => x.kind === "standard").map((x) => x.id)).toEqual([s.open]);
    await expect(getPage(db(), limited, p.playbook as string)).rejects.toMatchObject({
      details: { reason: "credentialSpaces" },
    });
    const hits = await searchPages(db(), limited, { query: "zanzibar", rerank: false });
    expect(hits.every((h) => h.page.spaceId === s.open)).toBe(true);
  });

  it("notes-only and write-only credentials see no shared space", async () => {
    expect(await accessibleSpaceIds(db(), claude({ scopes: ["notes"] }))).toEqual([]);
    expect(await accessibleSpaceIds(db(), claude({ scopes: ["wiki:write"] }))).toEqual([]);
    await expect(getPage(db(), claude({ scopes: ["notes"] }), p.public as string)).rejects.toMatchObject(
      notFound,
    );
  });
});
