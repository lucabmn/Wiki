import type { Database } from "@octavo/db";
import { member, oauthConsent } from "@octavo/db/schema";
import { and, count, eq } from "drizzle-orm";
import { canEditPage, canManageWorkspace } from "./access.ts";
import { getCompanyProfile } from "./company-profile.ts";
import { countOpenGaps } from "./gaps.ts";
import { listApiKeys } from "./integrations.ts";
import { loadPage } from "./pages.ts";
import type { Principal } from "./principal.ts";
import { countReviews, type PageReview, type ReviewCounts, reviewsOf } from "./reviews.ts";
import { countSkills, mayManageSkill, pageSkillOf } from "./skills.ts";

export type CompanyAiOverview = {
  canManage: boolean;
  hasProfile: boolean;
  skills: number;
  reviews: ReviewCounts;
  /** The caller's own connected AI clients and API keys. */
  connections: number;
  members: number;
  /** Admins only; null for everyone else. */
  openGaps: number | null;
};

/** Where the workspace stands on the way to its company AI. */
export async function companyAiOverview(db: Database, principal: Principal): Promise<CompanyAiOverview> {
  const canManage = canManageWorkspace(principal);
  const [profile, skills, reviews, [consents], [members], keys, openGaps] = await Promise.all([
    getCompanyProfile(db, principal.organizationId),
    countSkills(db, principal),
    countReviews(db, principal),
    db
      .select({ n: count() })
      .from(oauthConsent)
      .where(
        and(
          eq(oauthConsent.userId, principal.userId),
          eq(oauthConsent.referenceId, principal.organizationId),
        ),
      ),
    db.select({ n: count() }).from(member).where(eq(member.organizationId, principal.organizationId)),
    principal.via === "session" ? listApiKeys(db, principal) : [],
    canManage ? countOpenGaps(db, principal) : null,
  ]);
  return {
    canManage,
    hasProfile: Boolean(profile.about || profile.rules || profile.glossary.length),
    skills,
    reviews,
    connections: (consents?.n ?? 0) + keys.filter((k) => k.mine).length,
    members: members?.n ?? 0,
    openGaps,
  };
}

export type PageKnowledge = {
  skill: { name: string; description: string; enabled: boolean } | null;
  review: PageReview | null;
  canManageSkill: boolean;
  canReview: boolean;
};

/** What the page header shows: whether the page is checked and whether it is a skill. */
export async function pageKnowledge(db: Database, principal: Principal, id: string): Promise<PageKnowledge> {
  const access = await loadPage(db, principal, id);
  if (access.space.kind !== "standard")
    return { skill: null, review: null, canManageSkill: false, canReview: false };
  const [skill, reviews] = await Promise.all([pageSkillOf(db, id), reviewsOf(db, [id])]);
  return {
    skill,
    review: reviews.get(id) ?? null,
    // AI clients only get published pages.
    canManageSkill:
      mayManageSkill(principal, access) && (Boolean(skill) || access.page.status === "published"),
    canReview: principal.via === "session" && canEditPage(access, principal),
  };
}
