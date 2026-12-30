/**
 * Demo workspace "Fernhill Robotics". Idempotent: users, memberships, spaces and pages that already exist are kept.
 * `pnpm db:seed` runs it (see run.ts); the search evaluation seeds an in-memory database with it.
 */
import type { Database } from "@octavo/db";
import {
  account,
  member,
  organization,
  page,
  recentPage,
  space,
  spaceGrant,
  user,
  userGroup,
  userGroupMember,
  workspaceSettings,
} from "@octavo/db/schema";
import { createId } from "@paralleldrive/cuid2";
import { hashPassword } from "better-auth/crypto";
import { and, eq, isNull } from "drizzle-orm";
import type { StorageDriver } from "../files/storage.ts";
import { syncPageLinks } from "../links.ts";
import { excerptOf, markdownToTiptap, tiptapToMarkdown } from "../markdown.ts";
import { createPage, setFavorite } from "../pages.ts";
import { principalFromSession, type Principal } from "../principal.ts";
import { getPageRestrictions, setPageRestrictions } from "../restrictions.ts";
import { createShare } from "../share.ts";
import { createSpace } from "../spaces.ts";
import { syncPageTasks } from "../task-index.ts";
import { getSettings } from "../workspace.ts";
import { seedCompanyAi } from "./company-ai.ts";
import { seedProposals } from "./proposals.ts";
import { seedImages } from "./images.ts";
import { MORE_PAGES } from "./more-pages.ts";
import { PAGES } from "./pages.ts";
import { seedPrivateNotes } from "./private.ts";
import { GROUPS, RESTRICTED_PAGES, SEED_DOMAIN, SEED_PASSWORD, SPACES, USERS, WORKSPACE } from "./spaces.ts";
import { seedMentionNotice, withChecklist } from "./tasks.ts";
import { seedTemplatesAndReads } from "./templates.ts";

const DAY = 86_400_000;

async function ensureUser(db: Database, name: string, email: string, passwordHash: string): Promise<string> {
  const [existing] = await db.select({ id: user.id }).from(user).where(eq(user.email, email)).limit(1);
  if (existing) return existing.id;
  const id = createId();
  const now = new Date();
  await db.insert(user).values({ id, name, email, emailVerified: true, createdAt: now, updatedAt: now });
  await db.insert(account).values({
    id: createId(),
    accountId: id,
    providerId: "credential",
    userId: id,
    password: passwordHash,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

async function ensureWorkspace(db: Database): Promise<string> {
  const [existing] = await db
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.slug, WORKSPACE.slug))
    .limit(1);
  if (existing) return existing.id;
  const id = createId();
  await db
    .insert(organization)
    .values({ id, name: WORKSPACE.name, slug: WORKSPACE.slug, createdAt: new Date() });
  // AI may write, with approval: the demo Inbox shows what that looks like.
  await db
    .insert(workspaceSettings)
    .values({ organizationId: id, aiWriteEnabled: true, publicLinksEnabled: true });
  return id;
}

async function ensureMember(db: Database, organizationId: string, userId: string, role: string) {
  const [existing] = await db
    .select({ id: member.id })
    .from(member)
    .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)))
    .limit(1);
  if (!existing)
    await db.insert(member).values({ id: createId(), organizationId, userId, role, createdAt: new Date() });
}

/** Replaces `](page:key)` placeholders with real page links. */
const resolveLinks = (markdown: string, ids: Map<string, string>) =>
  markdown.replace(/\]\(page:([a-z0-9-]+)\)/g, (_, key: string) => {
    const id = ids.get(key);
    if (!id) throw new Error(`Seed page links to unknown page "${key}"`);
    return `](/pages/${id})`;
  });

const ALL_PAGES = [...PAGES, ...MORE_PAGES];

export async function seedDemo(db: Database, storage: StorageDriver) {
  const passwordHash = await hashPassword(SEED_PASSWORD);
  const userIds = new Map<string, string>();
  for (const u of USERS)
    userIds.set(u.key, await ensureUser(db, u.name, `${u.key}@${SEED_DOMAIN}`, passwordHash));

  const organizationId = await ensureWorkspace(db);
  for (const u of USERS) await ensureMember(db, organizationId, userIds.get(u.key) ?? "", u.role);

  const principals = new Map<string, Principal>();
  for (const [key, userId] of userIds) {
    principals.set(key, await principalFromSession(db, { userId, activeOrganizationId: organizationId }));
  }
  const as = (key: string) => {
    const p = principals.get(key);
    if (!p) throw new Error(`Unknown seed user "${key}"`);
    return p;
  };

  const groupIds = new Map<string, string>();
  for (const g of GROUPS) {
    const [existing] = await db
      .select({ id: userGroup.id })
      .from(userGroup)
      .where(and(eq(userGroup.organizationId, organizationId), eq(userGroup.name, g.name)))
      .limit(1);
    const id =
      existing?.id ??
      (
        await db
          .insert(userGroup)
          .values({ organizationId, name: g.name, description: g.description })
          .returning({ id: userGroup.id })
      )[0]?.id ??
      "";
    groupIds.set(g.key, id);
    await db
      .insert(userGroupMember)
      .values(g.members.map((m) => ({ groupId: id, userId: userIds.get(m) ?? "" })))
      .onConflictDoNothing();
  }

  const spaceIds = new Map<string, string>();
  for (const s of SPACES) {
    const [existing] = await db
      .select({ id: space.id })
      .from(space)
      .where(and(eq(space.organizationId, organizationId), eq(space.name, s.name)))
      .limit(1);
    const id =
      existing?.id ??
      (
        await createSpace(db, as(s.creator), {
          name: s.name,
          description: s.description,
          icon: s.icon,
          color: s.color,
          ...(s.defaultAccess ? { defaultAccess: s.defaultAccess } : {}),
          ...(s.aiAccess ? { aiAccess: s.aiAccess } : {}),
        })
      ).id;
    spaceIds.set(s.key, id);
    for (const g of s.grants ?? []) {
      const subject =
        "user" in g
          ? { subjectType: "user" as const, subjectId: userIds.get(g.user) ?? "" }
          : { subjectType: "group" as const, subjectId: groupIds.get(g.group) ?? "" };
      await db
        .insert(spaceGrant)
        .values({ spaceId: id, ...subject, level: g.level })
        .onConflictDoNothing();
    }
  }

  // Pages: create the missing ones (parents come first), then fill in links and dates.
  const pageIds = new Map<string, string>();
  const created = new Set<string>();
  for (const p of ALL_PAGES) {
    const spaceId = spaceIds.get(p.space) ?? "";
    const parentId = p.parent ? (pageIds.get(p.parent) ?? null) : null;
    const [existing] = await db
      .select({ id: page.id })
      .from(page)
      .where(and(eq(page.spaceId, spaceId), eq(page.title, p.title), isNull(page.deletedAt)))
      .limit(1);
    if (existing) {
      pageIds.set(p.key, existing.id);
      continue;
    }
    const row = await createPage(db, as(p.author), {
      spaceId,
      parentId,
      title: p.title,
      markdown: "",
      status: p.status ?? "published",
    });
    pageIds.set(p.key, row.id);
    created.add(p.key);
  }

  const now = Date.now();
  for (const p of ALL_PAGES) {
    const id = pageIds.get(p.key);
    if (!id || !created.has(p.key)) continue;
    const content = markdownToTiptap(withChecklist(p.key, resolveLinks(p.body, pageIds), userIds, now));
    const at = new Date(now - p.daysAgo * DAY - Math.round(Math.random() * 6 * 3_600_000));
    await db
      .update(page)
      .set({
        content,
        contentMarkdown: tiptapToMarkdown(content),
        excerpt: excerptOf(content),
        createdAt: new Date(at.getTime() - 3 * DAY),
        updatedAt: at,
        publishedAt: (p.status ?? "published") === "published" ? at : null,
      })
      .where(eq(page.id, id));
  }

  const images = await seedImages(db, storage, pageIds, as);

  // Restricted pages: set once, while the page has no restrictions yet.
  for (const r of RESTRICTED_PAGES) {
    const pageId = pageIds.get(r.page);
    if (!pageId) continue;
    const current = await getPageRestrictions(db, as(r.by), pageId);
    if (current.view.length || current.edit.length) continue;
    await setPageRestrictions(db, as(r.by), pageId, {
      view: r.view.map((key) => ({ type: "group" as const, id: groupIds.get(key) ?? "" })),
      edit: [],
    });
  }

  // Content was written directly above, so the link table is filled from the final documents.
  for (const key of created) {
    const id = pageIds.get(key) ?? "";
    const [row] = await db
      .select({ content: page.content, version: page.version })
      .from(page)
      .where(eq(page.id, id))
      .limit(1);
    if (!row) continue;
    await syncPageLinks(db, { id, organizationId }, row.content);
    await syncPageTasks(db, { id, organizationId, version: row.version }, row.content);
  }
  if (created.has("people-hiring")) await seedMentionNotice(db, organizationId, pageIds, userIds, now);

  // One page customers get by link.
  const guide = created.has("support-dashboard") ? pageIds.get("support-dashboard") : undefined;
  if (guide && (await getSettings(db, organizationId)).publicLinksEnabled) {
    await createShare(db, as("mara"), guide, { days: null });
  }

  const privateNotes = await seedPrivateNotes(db, as("mara"), as("jonas"));
  const proposals = await seedProposals(db, as("mara"));
  await seedCompanyAi(db, as("mara"), pageIds);
  await seedTemplatesAndReads(db, as, spaceIds);

  // A little personal state for Mara, so Home has something to continue.
  if (created.size) {
    const mara = as("mara");
    const viewed = ["support-stalled", "eng-adr-012", "people-remote", "sales-pricing", "eng-platform"];
    for (const [i, key] of viewed.entries()) {
      const pageId = pageIds.get(key);
      if (!pageId) continue;
      await db
        .insert(recentPage)
        .values({ userId: mara.userId, pageId, viewedAt: new Date(now - i * 3_600_000) })
        .onConflictDoNothing();
    }
    for (const key of ["eng-handbook", "sales-pitch"]) {
      const pageId = pageIds.get(key);
      if (pageId) await setFavorite(db, mara, pageId, true);
    }
  }

  return {
    users: userIds.size,
    groups: groupIds.size,
    spaces: spaceIds.size,
    pages: pageIds.size,
    createdPages: created.size,
    images,
    privateNotes,
    proposals,
  };
}
