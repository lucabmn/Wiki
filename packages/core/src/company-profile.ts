import type { Database } from "@octavo/db";
import { companyProfile, type GlossaryEntry, user } from "@octavo/db/schema";
import { eq } from "drizzle-orm";
import { assert, canManageWorkspace } from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { MAX_ABOUT_CHARS, MAX_GLOSSARY, MAX_RULES_CHARS } from "./company-ai-options.ts";
import { invalid } from "./errors.ts";
import type { Principal } from "./principal.ts";

/*
 * The company profile: what every connected AI is told before it answers (who we are, how to answer, what our
 * words mean). Written by admins, readable by every member and their AI clients, so nothing confidential
 * belongs in it.
 */

export type CompanyProfile = {
  about: string;
  rules: string;
  glossary: GlossaryEntry[];
  updatedAt: Date | null;
  updatedByName: string | null;
};

export async function getCompanyProfile(db: Database, organizationId: string): Promise<CompanyProfile> {
  const [row] = await db
    .select({
      about: companyProfile.about,
      rules: companyProfile.rules,
      glossary: companyProfile.glossary,
      updatedAt: companyProfile.updatedAt,
      updatedByName: user.name,
    })
    .from(companyProfile)
    .leftJoin(user, eq(user.id, companyProfile.updatedBy))
    .where(eq(companyProfile.organizationId, organizationId))
    .limit(1);
  return row ?? { about: "", rules: "", glossary: [], updatedAt: null, updatedByName: null };
}

export type CompanyProfileInput = { about?: string; rules?: string; glossary?: GlossaryEntry[] };

/** Trims, drops empty rows and keeps the last meaning of a term listed twice. */
function cleanGlossary(entries: GlossaryEntry[]): GlossaryEntry[] {
  const byTerm = new Map<string, GlossaryEntry>();
  for (const entry of entries) {
    const term = entry.term.replace(/\s+/g, " ").trim();
    const meaning = entry.meaning.replace(/\s+/g, " ").trim();
    if (term && meaning) byTerm.set(term.toLowerCase(), { term, meaning });
  }
  return [...byTerm.values()];
}

export async function updateCompanyProfile(
  db: Database,
  principal: Principal,
  input: CompanyProfileInput,
  meta?: RequestMeta,
): Promise<CompanyProfile> {
  assert(
    canManageWorkspace(principal),
    "access.admin_only",
    "Only workspace admins can change the company profile.",
  );
  const glossary = input.glossary && cleanGlossary(input.glossary);
  const tooLong =
    (input.about?.length ?? 0) > MAX_ABOUT_CHARS
      ? MAX_ABOUT_CHARS
      : (input.rules?.length ?? 0) > MAX_RULES_CHARS
        ? MAX_RULES_CHARS
        : null;
  if (tooLong) {
    throw invalid("company_ai.text_too_long", `Texts can have at most ${tooLong} characters.`, {
      max: tooLong,
    });
  }
  if (glossary && glossary.length > MAX_GLOSSARY) {
    throw invalid("company_ai.glossary_too_long", `The glossary can have at most ${MAX_GLOSSARY} terms.`, {
      max: MAX_GLOSSARY,
    });
  }
  const values = {
    ...(input.about !== undefined ? { about: input.about.trim() } : {}),
    ...(input.rules !== undefined ? { rules: input.rules.trim() } : {}),
    ...(glossary ? { glossary } : {}),
    updatedBy: principal.userId,
    updatedAt: new Date(),
  };
  await db
    .insert(companyProfile)
    .values({ organizationId: principal.organizationId, ...values })
    .onConflictDoUpdate({ target: companyProfile.organizationId, set: values });
  await appendAudit(
    db,
    principal,
    {
      action: "company_profile.update",
      metadata: { changed: Object.keys(input), ...(glossary ? { terms: glossary.length } : {}) },
    },
    meta,
  );
  return getCompanyProfile(db, principal.organizationId);
}
