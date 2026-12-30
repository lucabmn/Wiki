import type { Database } from "@octavo/db";
import { auditLog, page, pageSkill, space } from "@octavo/db/schema";
import { env } from "@octavo/env";
import { and, count, eq, gte, inArray, isNull, ne, type SQL, sql } from "drizzle-orm";
import { assert, canEditPage, type PageAccess, readablePageCondition } from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { MAX_SKILL_DESCRIPTION, MAX_SKILL_NAME, MAX_SKILLS, SKILL_NAME } from "./company-ai-options.ts";
import { conflict, invalid, notFound } from "./errors.ts";
import { loadPage } from "./pages.ts";
import type { Principal } from "./principal.ts";
import { slugify, uniqueSlug } from "./slug.ts";

/*
 * Skills: wiki pages that teach every connected AI how the company does something. The page holds the
 * instructions and keeps its own access rules; whoever cannot read the page has no such skill. Because a skill
 * steers the AI of every colleague, only people who manage the space (or workspace admins who can edit the
 * page) make one, and AI clients never change a skill page without a person's approval (see pages.ts).
 */

export type Skill = {
  pageId: string;
  name: string;
  /** When to use it. */
  description: string;
  enabled: boolean;
  title: string;
  icon: string | null;
  spaceId: string;
  spaceName: string;
  spaceSlug: string;
  version: number;
  updatedAt: Date;
};

export type SkillDetail = Skill & { markdown: string };

const columns = {
  pageId: pageSkill.pageId,
  name: pageSkill.name,
  description: pageSkill.description,
  enabled: pageSkill.enabled,
  title: page.title,
  icon: page.icon,
  spaceId: page.spaceId,
  spaceName: space.name,
  spaceSlug: space.slug,
  version: page.version,
  updatedAt: page.updatedAt,
};

const usable = (principal: Principal, where?: SQL) =>
  and(
    eq(pageSkill.organizationId, principal.organizationId),
    eq(space.kind, "standard"),
    eq(page.status, "published"),
    isNull(page.deletedAt),
    readablePageCondition(principal),
    where,
  );

/** Skills the caller can use, by name. `all` includes the ones switched off (for the settings screen). */
export async function listSkills(
  db: Database,
  principal: Principal,
  options: { all?: boolean } = {},
): Promise<Skill[]> {
  return db
    .select(columns)
    .from(pageSkill)
    .innerJoin(page, eq(page.id, pageSkill.pageId))
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(usable(principal, options.all ? undefined : eq(pageSkill.enabled, true)))
    .orderBy(pageSkill.name)
    .limit(MAX_SKILLS);
}

/** Skills with their instructions; `name` for one. */
export async function skillDetails(
  db: Database,
  principal: Principal,
  name?: string,
): Promise<SkillDetail[]> {
  return db
    .select({ ...columns, markdown: page.contentMarkdown })
    .from(pageSkill)
    .innerJoin(page, eq(page.id, pageSkill.pageId))
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(
      usable(principal, and(eq(pageSkill.enabled, true), name ? eq(pageSkill.name, name) : undefined) as SQL),
    )
    .orderBy(pageSkill.name)
    .limit(name ? 1 : MAX_SKILLS);
}

/** How often AI clients used each skill since `since` (from the audit log); counts only. */
export async function skillUses(
  db: Database,
  principal: Principal,
  pageIds: string[],
  since: Date,
): Promise<Map<string, number>> {
  if (!pageIds.length) return new Map();
  const rows = await db
    .select({ id: auditLog.targetId, n: count() })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.organizationId, principal.organizationId),
        gte(auditLog.createdAt, since),
        eq(auditLog.action, "ai.use_skill"),
        inArray(auditLog.targetId, pageIds),
      ),
    )
    .groupBy(auditLog.targetId);
  return new Map(rows.map((r) => [r.id ?? "", r.n]));
}

export async function pageSkillOf(db: Database, pageId: string) {
  const [row] = await db
    .select({
      name: pageSkill.name,
      description: pageSkill.description,
      enabled: pageSkill.enabled,
    })
    .from(pageSkill)
    .where(eq(pageSkill.pageId, pageId))
    .limit(1);
  return row ?? null;
}

/** People who manage the space, or workspace admins who can edit the page; only in the app. */
export const mayManageSkill = (principal: Principal, access: PageAccess): boolean =>
  principal.via === "session" &&
  access.space.kind === "standard" &&
  canEditPage(access, principal) &&
  (access.level === "manage" || principal.role === "owner" || principal.role === "admin");

export type SkillInput = {
  /** Left out: made from the page title. */
  name?: string;
  description: string;
  enabled?: boolean;
};

/** Makes a page a skill or changes its name, description and switch. */
export async function setSkill(
  db: Database,
  principal: Principal,
  pageId: string,
  input: SkillInput,
  meta?: RequestMeta,
) {
  const access = await loadPage(db, principal, pageId);
  if (access.space.kind !== "standard")
    throw invalid("skill.shared_wiki_only", "Only pages of the shared wiki can be skills.");
  assert(
    mayManageSkill(principal, access),
    "skill.not_allowed",
    "Only people who manage this space can turn its pages into skills.",
  );
  const description = input.description.replace(/\s+/g, " ").trim();
  if (!description) throw invalid("skill.description_missing", "Say when AI should use this skill.");
  if (description.length > MAX_SKILL_DESCRIPTION) {
    throw invalid(
      "skill.description_too_long",
      `The description can have at most ${MAX_SKILL_DESCRIPTION} characters.`,
      { max: MAX_SKILL_DESCRIPTION },
    );
  }
  const current = await pageSkillOf(db, pageId);
  const taken = async (name: string) => {
    const [row] = await db
      .select({ id: pageSkill.pageId })
      .from(pageSkill)
      .where(
        and(
          eq(pageSkill.organizationId, principal.organizationId),
          eq(pageSkill.name, name),
          ne(pageSkill.pageId, pageId),
        ),
      )
      .limit(1);
    return Boolean(row);
  };
  let name = input.name?.trim() || current?.name;
  if (name === undefined) {
    // Room for a "-2" when the title is taken.
    name = await uniqueSlug(
      slugify(access.page.title, "skill")
        .slice(0, MAX_SKILL_NAME - 4)
        .replace(/-+$/, ""),
      taken,
    );
  } else if (!SKILL_NAME.test(name) || name.length > MAX_SKILL_NAME) {
    throw invalid(
      "skill.name_invalid",
      `Names use lower-case letters, digits and single hyphens, at most ${MAX_SKILL_NAME} characters.`,
      { max: MAX_SKILL_NAME },
    );
  } else if (await taken(name)) {
    throw conflict("skill.name_taken", `Another skill is already called "${name}".`, { name });
  }
  if (!current) {
    const [total] = await db
      .select({ n: count() })
      .from(pageSkill)
      .where(eq(pageSkill.organizationId, principal.organizationId));
    if ((total?.n ?? 0) >= MAX_SKILLS)
      throw conflict("skill.too_many", `A workspace can have at most ${MAX_SKILLS} skills.`, {
        max: MAX_SKILLS,
      });
  }
  const values = {
    name,
    description,
    enabled: input.enabled ?? current?.enabled ?? true,
    updatedAt: new Date(),
  };
  await db
    .insert(pageSkill)
    .values({
      pageId,
      organizationId: principal.organizationId,
      createdBy: principal.userId,
      ...values,
    })
    .onConflictDoUpdate({ target: pageSkill.pageId, set: values });
  await appendAudit(
    db,
    principal,
    {
      action: "skill.set",
      target: { type: "page", id: pageId, label: access.page.title },
      metadata: { name, enabled: values.enabled, created: !current },
    },
    meta,
  );
  return { name, description, enabled: values.enabled };
}

/** The page stays; AI clients just no longer get it as a skill. */
export async function removeSkill(db: Database, principal: Principal, pageId: string, meta?: RequestMeta) {
  const access = await loadPage(db, principal, pageId);
  assert(
    mayManageSkill(principal, access),
    "skill.not_allowed",
    "Only people who manage this space can turn its pages into skills.",
  );
  const [removed] = await db
    .delete(pageSkill)
    .where(eq(pageSkill.pageId, pageId))
    .returning({ name: pageSkill.name });
  if (!removed) throw notFound("skill");
  await appendAudit(
    db,
    principal,
    {
      action: "skill.remove",
      target: { type: "page", id: pageId, label: access.page.title },
      metadata: { name: removed.name },
    },
    meta,
  );
}

/** Page links in stored Markdown are app paths; outside the app they need the origin. */
export const absoluteLinks = (markdown: string, baseUrl: string) =>
  markdown.replace(/\]\((\/(?:pages|api\/files)\/)/g, `](${baseUrl}$1`);

export type SkillFrontmatter = {
  name: string;
  description: string;
  metadata: { title: string; source: string; version: string };
};

/** The page as an Agent Skills `SKILL.md`. The same page version always gives the same bytes. */
export function skillFile(
  skill: SkillDetail,
  baseUrl: string = env.APP_URL,
): { frontmatter: SkillFrontmatter; text: string } {
  const frontmatter: SkillFrontmatter = {
    name: skill.name,
    description: skill.description,
    metadata: {
      title: skill.title.trim() || skill.name,
      source: `${baseUrl}/pages/${skill.pageId}`,
      version: String(skill.version),
    },
  };
  // JSON strings are valid YAML, so quotes, colons and umlauts in the texts need no other escaping.
  const yaml = [
    "---",
    `name: ${JSON.stringify(frontmatter.name)}`,
    `description: ${JSON.stringify(frontmatter.description)}`,
    "metadata:",
    ...Object.entries(frontmatter.metadata).map(([key, value]) => `  ${key}: ${JSON.stringify(value)}`),
    "---",
  ].join("\n");
  const body = absoluteLinks(skill.markdown, baseUrl).trim();
  return { frontmatter, text: `${yaml}\n\n# ${frontmatter.metadata.title}\n\n${body}\n` };
}

/** Skills and pages for the setup overview. */
export async function countSkills(db: Database, principal: Principal): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(pageSkill)
    .innerJoin(page, eq(page.id, pageSkill.pageId))
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(usable(principal, eq(pageSkill.enabled, true)));
  return row?.n ?? 0;
}
