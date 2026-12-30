import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import {
  auditLog,
  inboxNotice,
  job,
  knowledgeGap,
  member,
  organization,
  page,
  pageReview,
  space,
  user,
  workspaceSettings,
} from "@octavo/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { companyAiOverview, pageKnowledge } from "./company-ai.ts";
import { MAX_GLOSSARY, MAX_RULES_CHARS } from "./company-ai-options.ts";
import { getCompanyProfile, updateCompanyProfile } from "./company-profile.ts";
import { decideGap, gapKey, listGaps, pruneGaps, reportGap } from "./gaps.ts";
import { KNOWLEDGE_UPKEEP_JOB, scheduleKnowledgeUpkeep } from "./knowledge-upkeep.ts";
import { countUnreadNotices, listNotices } from "./notices.ts";
import { createPage, editPage, trashPage, updatePage } from "./pages.ts";
import { ALL_SCOPES, type Principal } from "./principal.ts";
import {
  addMonths,
  countReviews,
  listReviews,
  listUnchecked,
  remindDueReviews,
  removeReview,
  verifyPage,
} from "./reviews.ts";
import { listSkills, removeSkill, setSkill, skillDetails, skillFile } from "./skills.ts";
import { createSpace } from "./spaces.ts";

const ORG = "org_ai";
const OTHER = "org_other";
let handle: DatabaseHandle;
let team = "";
let closed = "";

const principal = (
  userId: string,
  role: Principal["role"],
  via: Principal["via"] = "session",
  organizationId = ORG,
): Principal => ({ userId, organizationId, role, via, scopes: ALL_SCOPES, actorLabel: userId });
const mara = principal("u_mara", "owner");
const ines = principal("u_ines", "editor");
const theo = principal("u_theo", "viewer");
const stranger = principal("u_x", "owner", "session", OTHER);

const newPage = (title: string, markdown = "Text.", spaceId = team) =>
  createPage(handle.db, mara, { spaceId, title, markdown });
const setStatus = (id: string, status: "draft" | "published") =>
  handle.db.update(page).set({ status }).where(eq(page.id, id));

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  await db.insert(organization).values([
    { id: ORG, name: "Fernhill", slug: "fernhill", createdAt: new Date() },
    { id: OTHER, name: "Other", slug: "other", createdAt: new Date() },
  ]);
  for (const p of [mara, ines, theo, stranger]) {
    await db.insert(user).values({ id: p.userId, name: p.userId, email: `${p.userId}@example.test` });
    await db.insert(member).values({
      id: `m_${p.userId}`,
      organizationId: p.organizationId,
      userId: p.userId,
      role: p.role,
      createdAt: new Date(),
    });
  }
  team = (await createSpace(db, mara, { name: "Team" })).id;
  closed = (await createSpace(db, mara, { name: "Closed", visibility: "private" })).id;
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("company profile", () => {
  it("is empty at first, written by admins only and cleaned", async () => {
    const { db } = handle;
    expect(await getCompanyProfile(db, ORG)).toMatchObject({ about: "", rules: "", glossary: [] });
    await expect(updateCompanyProfile(db, ines, { about: "x" })).rejects.toThrow(/admins/);
    await expect(
      updateCompanyProfile(db, principal("u_mara", "owner", "oauth"), { about: "x" }),
    ).rejects.toThrow(/admins/);
    const saved = await updateCompanyProfile(db, mara, {
      about: "  We grow plants. ",
      glossary: [
        { term: " Row ", meaning: "old" },
        { term: "row", meaning: "One line of plants" },
        { term: "", meaning: "nothing" },
      ],
    });
    expect(saved).toMatchObject({
      about: "We grow plants.",
      rules: "",
      glossary: [{ term: "row", meaning: "One line of plants" }],
      updatedByName: "u_mara",
    });
    // Fields left out stay.
    expect(await updateCompanyProfile(db, mara, { rules: "Say du." })).toMatchObject({
      about: "We grow plants.",
      rules: "Say du.",
    });
    expect((await getCompanyProfile(db, OTHER)).about).toBe("");
  });

  it("has limits", async () => {
    const { db } = handle;
    await expect(
      updateCompanyProfile(db, mara, { rules: "x".repeat(MAX_RULES_CHARS + 1) }),
    ).rejects.toMatchObject({ reason: "company_ai.text_too_long" });
    const glossary = Array.from({ length: MAX_GLOSSARY + 1 }, (_, i) => ({ term: `t${i}`, meaning: "m" }));
    await expect(updateCompanyProfile(db, mara, { glossary })).rejects.toMatchObject({
      reason: "company_ai.glossary_too_long",
    });
  });
});

describe("skills", () => {
  it("names a skill after its page, keeps names unique and lets only space managers set one", async () => {
    const { db } = handle;
    const quote = await newPage("Angebot schreiben");
    const twin = await newPage("Angebot schreiben");
    await expect(setSkill(db, ines, quote.id, { description: "x" })).rejects.toMatchObject({
      reason: "skill.not_allowed",
    });
    await expect(
      setSkill(db, principal("u_mara", "owner", "api_key"), quote.id, { description: "x" }),
    ).rejects.toMatchObject({ reason: "skill.not_allowed" });
    await expect(setSkill(db, mara, quote.id, { description: "  " })).rejects.toMatchObject({
      reason: "skill.description_missing",
    });
    const first = await setSkill(db, mara, quote.id, { description: "When someone\nwants a quote" });
    expect(first).toEqual({
      name: "angebot-schreiben",
      description: "When someone wants a quote",
      enabled: true,
    });
    const second = await setSkill(db, mara, twin.id, { description: "Second" });
    expect(second.name).not.toBe(first.name);
    await expect(setSkill(db, mara, twin.id, { name: first.name, description: "x" })).rejects.toMatchObject({
      reason: "skill.name_taken",
    });
    await expect(setSkill(db, mara, twin.id, { name: "Bad Name", description: "x" })).rejects.toMatchObject({
      reason: "skill.name_invalid",
    });
    // Switched off: gone for AI clients, still in the settings list.
    await setSkill(db, mara, twin.id, { description: "Second", enabled: false });
    expect((await listSkills(db, ines)).map((s) => s.name)).toEqual([first.name]);
    expect(await listSkills(db, ines, { all: true })).toHaveLength(2);
    expect(await skillDetails(db, ines, second.name)).toEqual([]);
    await removeSkill(db, mara, twin.id);
    await expect(removeSkill(db, mara, twin.id)).rejects.toThrow(/not found/i);
    expect(await listSkills(db, stranger)).toEqual([]);
  });

  it("follows the page's access, status and trash", async () => {
    const { db } = handle;
    const secret = await newPage("Closed routine", "Vault.", closed);
    await setSkill(db, mara, secret.id, { name: "closed-routine", description: "x" });
    const names = async (p: Principal) => (await listSkills(db, p)).map((s) => s.name);
    expect(await names(mara)).toContain("closed-routine");
    expect(await names(ines)).not.toContain("closed-routine");
    await setStatus(secret.id, "draft");
    expect(await names(mara)).not.toContain("closed-routine");
    await setStatus(secret.id, "published");
    await trashPage(db, mara, secret.id);
    expect(await names(mara)).not.toContain("closed-routine");
  });

  it("keeps skills of a space closed to AI from AI clients, not from people", async () => {
    const { db } = handle;
    const apart = await createSpace(db, mara, { name: "No AI" });
    const quiet = await newPage("Quiet routine", "Text.", apart.id);
    await setSkill(db, mara, quiet.id, { name: "quiet-routine", description: "x" });
    const client = principal("u_mara", "owner", "oauth");
    const has = async (p: Principal) => (await skillDetails(db, p, "quiet-routine")).length === 1;
    expect(await has(client)).toBe(true);
    await db.update(space).set({ aiAccess: "off" }).where(eq(space.id, apart.id));
    expect(await has(client)).toBe(false);
    expect(await has(mara)).toBe(true);
    await removeSkill(db, mara, quiet.id);
  });

  it("writes a SKILL.md with quoted front matter and absolute links", async () => {
    const { db } = handle;
    const target = await newPage("Price list");
    const source = await newPage("Tricky: page", `See [prices](/pages/${target.id}).`);
    await setSkill(db, mara, source.id, { name: "tricky", description: 'Use when "price": asked' });
    const [skill] = await skillDetails(db, mara, "tricky");
    if (!skill) throw new Error("no skill");
    const { text, frontmatter } = skillFile(skill, "https://wiki.test");
    expect(frontmatter.name).toBe("tricky");
    expect(text).toContain('description: "Use when \\"price\\": asked"');
    expect(text).toContain(`(https://wiki.test/pages/${target.id})`);
    expect(skillFile(skill, "https://wiki.test").text).toBe(text);
  });

  it("never lets an AI client change a skill page on its own", async () => {
    const { db } = handle;
    const steps = await newPage("Steps");
    const ai = principal("u_mara", "owner", "api_key");
    await updateWorkspaceForAi();
    await editPage(db, ai, steps.id, { mode: "append", markdown: "Fine." });
    await setSkill(db, mara, steps.id, { description: "x" });
    await expect(editPage(db, ai, steps.id, { mode: "append", markdown: "Bad." })).rejects.toMatchObject({
      reason: "ai.review_required",
    });
    await expect(updatePage(db, ai, steps.id, { version: 2, title: "Other" })).rejects.toMatchObject({
      reason: "ai.review_required",
    });
    // People still edit it directly.
    await updatePage(db, ines, steps.id, { version: 2, title: "Steps v2" });
  });
});

async function updateWorkspaceForAi() {
  const values = { aiWriteEnabled: true, aiWriteReview: false };
  await handle.db
    .insert(workspaceSettings)
    .values({ organizationId: ORG, ...values })
    .onConflictDoUpdate({ target: workspaceSettings.organizationId, set: values });
}

describe("checked pages", () => {
  it("goes from checked to changed to due, and only people who can edit check", async () => {
    const { db } = handle;
    const p = await newPage("Holiday policy");
    const input = { version: p.version, intervalMonths: 6 };
    await expect(verifyPage(db, theo, p.id, input)).rejects.toMatchObject({
      reason: "page.edit_not_allowed",
    });
    await expect(verifyPage(db, principal("u_mara", "owner", "oauth"), p.id, input)).rejects.toMatchObject({
      reason: "api.browser_only",
    });
    await expect(verifyPage(db, ines, p.id, { ...input, version: 99 })).rejects.toMatchObject({
      reason: "page.changed_elsewhere",
    });
    await expect(verifyPage(db, ines, p.id, { ...input, intervalMonths: 5 })).rejects.toMatchObject({
      reason: "review.interval_invalid",
    });
    await expect(verifyPage(db, ines, p.id, { ...input, ownerId: "u_x" })).rejects.toMatchObject({
      reason: "subject.person_unknown",
    });
    const checked = await verifyPage(db, ines, p.id, input);
    expect(checked).toMatchObject({ state: "verified", ownerId: "u_ines", verifiedByName: "u_ines" });
    expect(checked.dueAt).toEqual(addMonths(checked.verifiedAt, 6));

    await updatePage(db, mara, p.id, { version: p.version, markdown: "New text." });
    expect((await pageKnowledge(db, theo, p.id)).review?.state).toBe("changed");
    expect((await listReviews(db, ines, { mine: true, attention: true })).map((r) => r.id)).toEqual([p.id]);
    expect(await listReviews(db, mara, { mine: true })).toEqual([]);

    await db
      .update(pageReview)
      .set({ dueAt: new Date(Date.now() - 1000) })
      .where(eq(pageReview.pageId, p.id));
    expect((await listReviews(db, mara))[0]).toMatchObject({ id: p.id, state: "due" });
    expect(await countReviews(db, mara)).toMatchObject({ verified: 0, attention: 1 });

    // Reminded once per due date.
    expect(await remindDueReviews(db)).toBe(1);
    expect(await remindDueReviews(db)).toBe(0);
    expect(await db.select().from(inboxNotice).where(eq(inboxNotice.kind, "review.due"))).toHaveLength(1);
    expect(await countUnreadNotices(db, ines)).toBe(1);
    expect((await listNotices(db, ines)).items[0]).toMatchObject({
      kind: "review.due",
      link: "/ai/knowledge",
    });

    await removeReview(db, ines, p.id);
    expect((await pageKnowledge(db, ines, p.id)).review).toBeNull();
  });

  it("lists unchecked pages the person can edit, what AI reads most first", async () => {
    const { db } = handle;
    const rare = await newPage("Rarely read");
    const popular = await newPage("Often read");
    const hidden = await newPage("Hidden", "Text.", closed);
    await db.insert(auditLog).values(
      [popular.id, popular.id, hidden.id].map((targetId) => ({
        organizationId: ORG,
        actorType: "oauth_client" as const,
        actorLabel: "Claude",
        action: "ai.fetch",
        targetType: "page",
        targetId,
      })),
    );
    const list = await listUnchecked(db, ines);
    expect(list[0]).toMatchObject({ id: popular.id, aiReads: 2 });
    expect(list.find((p) => p.id === rare.id)).toMatchObject({ aiReads: 0 });
    expect(list.map((p) => p.id)).not.toContain(hidden.id);
    await verifyPage(db, ines, popular.id, { version: popular.version, intervalMonths: null });
    expect((await listUnchecked(db, ines)).map((p) => p.id)).not.toContain(popular.id);
    // Viewers cannot check anything, so there is nothing to show them.
    expect(await listUnchecked(db, theo)).toEqual([]);
    expect(await listUnchecked(db, stranger)).toEqual([]);
  });

  it("counts months from the end of a month to the end of a month", () => {
    expect(addMonths(new Date("2026-08-31T10:00:00Z"), 6).toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(addMonths(new Date("2026-01-15T10:00:00Z"), 12).toISOString()).toBe("2027-01-15T10:00:00.000Z");
  });
});

describe("knowledge gaps", () => {
  it("counts the same question up, whatever the word order, and never says who asked", async () => {
    const { db } = handle;
    const ask = (question: string, p = theo) => reportGap(db, p, { question });
    expect(gapKey("Wie lange ist die Kündigungsfrist?")).toBe(gapKey("Kündigungsfrist: wie lange?"));
    expect(await ask("Wie lange ist die Kündigungsfrist im Wartungsvertrag?")).toEqual({ outcome: "added" });
    expect(await ask("Kündigungsfrist im Wartungsvertrag, wie lange?")).toEqual({ outcome: "counted" });
    expect(await ask("Who waters the greenhouse on Sundays?")).toEqual({ outcome: "added" });
    await expect(ask("?!")).rejects.toMatchObject({ reason: "gap.question_missing" });
    await expect(listGaps(db, ines)).rejects.toThrow(/admins/);
    const [top, second] = await listGaps(db, mara);
    expect(top).toMatchObject({ count: 2, status: "open" });
    expect(second?.count).toBe(1);
    expect(JSON.stringify([top, second])).not.toContain("u_theo");
    expect(JSON.stringify(await db.select().from(knowledgeGap))).not.toContain("u_theo");
    expect(await listGaps(db, stranger)).toEqual([]);
  });

  it("reopens a resolved question that comes up again and keeps a dismissed one closed", async () => {
    const { db } = handle;
    const [gap] = await listGaps(db, mara);
    if (!gap) throw new Error("no gap");
    const answer = await newPage("Maintenance contract");
    await decideGap(db, mara, gap.id, { status: "resolved", pageId: answer.id });
    expect((await listGaps(db, mara, { status: "resolved" }))[0]).toMatchObject({
      pageId: answer.id,
      pageTitle: "Maintenance contract",
    });
    await reportGap(db, ines, { question: gap.question });
    expect((await listGaps(db, mara)).map((g) => g.id)).toContain(gap.id);
    await decideGap(db, mara, gap.id, { status: "dismissed" });
    await reportGap(db, ines, { question: gap.question });
    expect((await listGaps(db, mara)).map((g) => g.id)).not.toContain(gap.id);
    await expect(decideGap(db, stranger, gap.id, { status: "open" })).rejects.toThrow(/not found/i);
    const entries = await db.select().from(auditLog).where(eq(auditLog.action, "gap.decide"));
    expect(JSON.stringify(entries)).not.toContain("Wartungsvertrag");
  });

  it("deletes questions nobody asked for a year", async () => {
    const { db } = handle;
    expect(await pruneGaps(db)).toBe(0);
    expect(await pruneGaps(db, new Date(Date.now() + 366 * 86_400_000))).toBe(2);
  });
});

describe("overview and upkeep", () => {
  it("shows open gaps to admins only", async () => {
    const { db } = handle;
    expect(await companyAiOverview(db, mara)).toMatchObject({
      canManage: true,
      hasProfile: true,
      openGaps: 0,
    });
    expect(await companyAiOverview(db, ines)).toMatchObject({ canManage: false, openGaps: null });
  });

  it("queues one run per day", async () => {
    const { db } = handle;
    await scheduleKnowledgeUpkeep(db);
    await scheduleKnowledgeUpkeep(db);
    expect(await db.select().from(job).where(eq(job.kind, KNOWLEDGE_UPKEEP_JOB))).toHaveLength(1);
  });
});
