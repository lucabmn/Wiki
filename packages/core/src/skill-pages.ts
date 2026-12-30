import type { Database } from "@octavo/db";
import { pageSkill } from "@octavo/db/schema";
import { eq } from "drizzle-orm";

/**
 * Whether AI clients get this page as a skill (also while switched off). A skill steers the AI of every
 * colleague, so AI clients change such a page only through a proposal a person approves.
 */
export async function isSkillPage(db: Database, pageId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: pageSkill.pageId })
    .from(pageSkill)
    .where(eq(pageSkill.pageId, pageId))
    .limit(1);
  return Boolean(row);
}
