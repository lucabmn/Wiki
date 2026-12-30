import type { Database } from "@octavo/db";
import { knowledgeGap, page, pageReview } from "@octavo/db/schema";
import { eq } from "drizzle-orm";
import { getCompanyProfile, updateCompanyProfile } from "../company-profile.ts";
import { reportGap } from "../gaps.ts";
import type { Principal } from "../principal.ts";
import { verifyPage } from "../reviews.ts";
import { setSkill } from "../skills.ts";

const DAY = 86_400_000;

const PROFILE = {
  about: `Fernhill Robotics builds Fern-3, a robot that picks tomatoes, peppers and cucumbers in commercial greenhouses. We sell and lease it to growers in Germany, the Netherlands and Belgium.

About 60 people work in Berlin and Utrecht. Customers get support in German, English and Dutch.`,
  rules: `Answer in the language of the question. In German, address customers with "Sie" and colleagues with "du".
Quote prices, dates and service levels only when they are in the wiki, and name the page.
Never promise a delivery date to a customer.
Write short, plain sentences. No marketing words.`,
  glossary: [
    { term: "Row", meaning: "One line of plants in a greenhouse; robots are assigned per row" },
    { term: "Dock", meaning: "The charging station of a Fern-3" },
    { term: "RMA", meaning: "Return of a defective part, see the page on spare parts" },
  ],
};

const SKILLS = [
  { page: "sales-quote", description: "When someone needs a quote or an example price for a customer" },
  {
    page: "support-escalation",
    description: "When a support case has to be handed over to engineering",
  },
  { page: "support-onboarding", description: "When a new customer starts and needs an onboarding plan" },
];

/** `due`: the check ran out this many days ago. */
const CHECKED: { page: string; months: number | null; due?: number }[] = [
  { page: "people-time-off", months: 12 },
  { page: "people-travel", months: 6 },
  { page: "support-priorities", months: 6 },
  { page: "support-rma", months: 12 },
  { page: "sales-pricing", months: 3, due: 4 },
  { page: "it-password", months: null },
];

const GAPS: [question: string, times: number][] = [
  ["Wie lange gilt die Garantie auf den Akku?", 5],
  ["Who approves discounts above 15 percent?", 3],
  ["Welche Impfungen brauche ich für Reisen nach Kenia?", 1],
];

/** Company profile, skills, checked pages and open questions; once per workspace. */
export async function seedCompanyAi(
  db: Database,
  owner: Principal,
  pageIds: ReadonlyMap<string, string>,
): Promise<void> {
  if ((await getCompanyProfile(db, owner.organizationId)).updatedAt) return;
  await updateCompanyProfile(db, owner, PROFILE);
  for (const skill of SKILLS) {
    const id = pageIds.get(skill.page);
    if (id) await setSkill(db, owner, id, { description: skill.description });
  }
  for (const check of CHECKED) {
    const id = pageIds.get(check.page);
    const [row] = id
      ? await db.select({ version: page.version }).from(page).where(eq(page.id, id)).limit(1)
      : [];
    if (!id || !row) continue;
    await verifyPage(db, owner, id, { version: row.version, intervalMonths: check.months });
    if (check.due) {
      const dueAt = new Date(Date.now() - check.due * DAY);
      await db
        .update(pageReview)
        .set({ dueAt, verifiedAt: new Date(dueAt.getTime() - 90 * DAY) })
        .where(eq(pageReview.pageId, id));
    }
  }
  for (const [question, times] of GAPS) {
    await reportGap(db, owner, { question });
    await db.update(knowledgeGap).set({ count: times }).where(eq(knowledgeGap.question, question));
  }
}
