import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { aiProposal, auditLog, member, organization, page, space, user } from "@octavo/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { createPage, getPage, updatePage } from "./pages.ts";
import { ALL_SCOPES, type Principal } from "./principal.ts";
import {
  countPending,
  createProposal,
  decideProposal,
  getProposal,
  listProposals,
  registerProposalApplier,
} from "./proposals.ts";

let handle: DatabaseHandle;
const ORG = "org_p";
const principal = (
  userId: string,
  role: Principal["role"],
  via: Principal["via"] = "session",
): Principal => ({
  userId,
  organizationId: ORG,
  role,
  via,
  scopes: ALL_SCOPES,
  actorLabel: userId,
});
const mara = principal("u_mara", "owner");
const jonas = principal("u_jonas", "admin");
const theo = principal("u_theo", "viewer");
const source = { type: "oauth" as const, id: "client_1", label: "Claude" };

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  const { db } = handle;
  for (const p of [mara, jonas, theo]) {
    await db.insert(user).values({ id: p.userId, name: p.userId, email: `${p.userId}@example.test` });
  }
  await db.insert(organization).values({ id: ORG, name: "P", slug: "p", createdAt: new Date() });
  for (const p of [mara, jonas, theo]) {
    await db.insert(member).values({
      id: `m_${p.userId}`,
      organizationId: ORG,
      userId: p.userId,
      role: p.role,
      createdAt: new Date(),
    });
  }
  await db.insert(space).values({ id: "s_ops", organizationId: ORG, name: "Ops", slug: "ops" });
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

const proposeCreate = (assigneeId = mara.userId) =>
  createProposal(handle.db, {
    organizationId: ORG,
    assigneeId,
    kind: "page.create",
    title: "New page: On-call rota",
    summary: "Nobody wrote the rota down yet.",
    payload: { spaceId: "s_ops", title: "On-call rota", markdown: "## Rota\n\nWeek 1: **Jonas**" },
    source,
  });

describe("proposals", () => {
  it("creates a page on approval, with the approver as author and the source as the client", async () => {
    const { db } = handle;
    const proposal = await proposeCreate();
    expect(proposal.status).toBe("pending");
    expect(proposal.preview).toMatchObject({ spaceName: "Ops", markdown: "## Rota\n\nWeek 1: **Jonas**\n" });
    expect(await countPending(db, mara)).toBe(1);
    expect((await listProposals(db, mara, { status: "pending" })).map((p) => p.id)).toEqual([proposal.id]);

    const decided = await decideProposal(db, mara, proposal.id, { decision: "approve" });
    expect(decided.status).toBe("applied");
    const pageId = String(decided.result?.pageId);
    const created = await getPage(db, mara, pageId);
    expect(created.title).toBe("On-call rota");
    expect(created.createdBy).toBe(mara.userId);
    expect(created.createdVia).toBe("Claude");
    // Drafted by AI, approved by the person: the AI provenance stays (AI Act Art. 50).
    expect(created.aiEditedVia).toBe("Claude");
    expect(created.aiEditedAt).toBeInstanceOf(Date);
    expect(await countPending(db, mara)).toBe(0);
    expect((await listProposals(db, mara, { status: "done" }))[0]?.id).toBe(proposal.id);

    const [audit] = await db.select().from(auditLog).where(eq(auditLog.action, "proposal.approve"));
    expect(audit?.metadata).toMatchObject({ ai: true, kind: "page.create", status: "applied" });
  });

  it("lets nobody but the assignee see or decide it", async () => {
    const { db } = handle;
    const proposal = await proposeCreate();
    await expect(decideProposal(db, jonas, proposal.id, { decision: "approve" })).rejects.toThrow(
      /not found/,
    );
    await expect(getProposal(db, jonas, proposal.id)).rejects.toThrow(/not found/);
    expect(await countPending(db, jonas)).toBe(0);
    // Not even the assignee through an API key or AI client.
    await expect(
      decideProposal(db, principal("u_mara", "owner", "api_key"), proposal.id, { decision: "approve" }),
    ).rejects.toThrow(/browser/);
    const rejected = await decideProposal(db, mara, proposal.id, { decision: "reject" });
    expect(rejected.status).toBe("rejected");
    await expect(decideProposal(db, mara, proposal.id, { decision: "approve" })).rejects.toThrow(/already/);
    const [audit] = await db.select().from(auditLog).where(eq(auditLog.action, "proposal.reject"));
    expect(audit?.metadata).toMatchObject({ ai: true });
  });

  it("refuses proposals for people who cannot do the action", async () => {
    await expect(proposeCreate(theo.userId)).rejects.toThrow(/cannot create pages/);
    await expect(proposeCreate("u_stranger")).rejects.toThrow(/not a member/);
  });

  it("applies approver edits over the payload", async () => {
    const { db } = handle;
    const proposal = await proposeCreate();
    const decided = await decideProposal(db, mara, proposal.id, {
      decision: "approve",
      edits: { title: "Rota (edited)" },
    });
    expect(decided.status).toBe("applied");
    expect(decided.result).toMatchObject({ title: "Rota (edited)", edited: ["title"] });
  });

  it("previews a page edit as before/after Markdown and applies it", async () => {
    const { db } = handle;
    const target = await createPage(db, jonas, {
      spaceId: "s_ops",
      title: "Release checklist",
      markdown: "## Steps\n\nTag the release.\n\n## Owners\n\nJonas",
    });
    const proposal = await createProposal(db, {
      organizationId: ORG,
      assigneeId: mara.userId,
      kind: "page.edit",
      title: "Update the release steps",
      payload: {
        pageId: target.id,
        baseVersion: target.version,
        edit: {
          mode: "replace_section",
          section: "Steps",
          markdown: "## Steps\n\nTag and sign the release.",
        },
      },
      source,
    });
    expect(proposal.preview).toMatchObject({
      pageTitle: "Release checklist",
      before: expect.stringContaining("Tag the release."),
      after: expect.stringContaining("Tag and sign the release."),
    });
    expect(String(proposal.preview.after)).toContain("## Owners");
    expect((await getProposal(db, mara, proposal.id)).outdated).toBe(false);

    const decided = await decideProposal(db, mara, proposal.id, { decision: "approve" });
    expect(decided.status).toBe("applied");
    const updated = await getPage(db, mara, target.id);
    expect(updated.contentMarkdown).toContain("Tag and sign the release.");
    expect(updated.contentMarkdown).toContain("## Owners");
    expect(updated.updatedBy).toBe(mara.userId);
  });

  it("fails with a clear error when the page changed since baseVersion", async () => {
    const { db } = handle;
    const target = await createPage(db, jonas, {
      spaceId: "s_ops",
      title: "Holidays",
      markdown: "Ask Ines.",
    });
    const proposal = await createProposal(db, {
      organizationId: ORG,
      assigneeId: mara.userId,
      kind: "page.edit",
      title: "Rewrite holidays page",
      payload: { pageId: target.id, baseVersion: target.version, markdown: "Ask Ines or Jonas." },
      source,
    });
    await updatePage(db, jonas, target.id, {
      version: target.version,
      markdown: "Ask Ines. Book in Personio.",
    });
    expect((await getProposal(db, mara, proposal.id)).outdated).toBe(true);

    const decided = await decideProposal(db, mara, proposal.id, { decision: "approve" });
    expect(decided.status).toBe("failed");
    expect(decided.error).toMatch(/changed after this edit was proposed/);
    expect(decided.result?.reason).toBe("proposal.base_outdated");
    const [row] = await db.select().from(page).where(eq(page.id, target.id));
    expect(row?.contentMarkdown).toContain("Personio");
  });

  it("rejects an edit proposal on a version that is already outdated", async () => {
    const { db } = handle;
    const target = await createPage(db, jonas, { spaceId: "s_ops", title: "Stale", markdown: "v1" });
    await expect(
      createProposal(db, {
        organizationId: ORG,
        assigneeId: mara.userId,
        kind: "page.edit",
        title: "Edit",
        payload: { pageId: target.id, baseVersion: target.version - 1, markdown: "v2" },
      }),
    ).rejects.toThrow(/changed since it was read/);
  });

  it("marks a proposal failed when its applier throws, and uses registered appliers", async () => {
    const { db } = handle;
    registerProposalApplier("test.boom", async () => {
      throw new Error("connector down");
    });
    const boom = await createProposal(db, {
      organizationId: ORG,
      assigneeId: mara.userId,
      kind: "test.boom",
      title: "Boom",
      payload: {},
    });
    const decided = await decideProposal(db, mara, boom.id, { decision: "approve" });
    expect(decided.status).toBe("failed");
    expect(decided.error).toMatch(/connector down/);

    const unknown = await createProposal(db, {
      organizationId: ORG,
      assigneeId: mara.userId,
      kind: "nobody.handles.this",
      title: "Unknown",
      payload: {},
    });
    expect((await decideProposal(db, mara, unknown.id, { decision: "approve" })).status).toBe("failed");
    const rows = await db.select().from(aiProposal).where(eq(aiProposal.status, "failed"));
    expect(rows.length).toBeGreaterThanOrEqual(2);
  });
});
