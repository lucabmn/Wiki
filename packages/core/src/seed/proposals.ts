import type { Database } from "@octavo/db";
import { aiProposal, page, space } from "@octavo/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import type { Principal } from "../principal.ts";
import { createProposal } from "../proposals.ts";

/** As if Claude, connected over MCP, had proposed them while tidying up the wiki with Mara. */
const CLAUDE = { type: "oauth" as const, id: null, label: "Claude" };

async function pageByTitle(db: Database, organizationId: string, spaceName: string, title: string) {
  const [row] = await db
    .select({ id: page.id, version: page.version, spaceId: page.spaceId })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(
      and(
        eq(page.organizationId, organizationId),
        eq(space.name, spaceName),
        eq(page.title, title),
        isNull(page.deletedAt),
      ),
    )
    .limit(1);
  return row;
}

/** Two proposals from Claude waiting in Mara's Inbox. */
export async function seedProposals(db: Database, mara: Principal): Promise<number> {
  const organizationId = mara.organizationId;
  const [existing] = await db
    .select({ id: aiProposal.id })
    .from(aiProposal)
    .where(
      and(
        eq(aiProposal.organizationId, organizationId),
        eq(aiProposal.assigneeId, mara.userId),
        eq(aiProposal.sourceLabel, CLAUDE.label),
      ),
    )
    .limit(1);
  if (existing) return 0;

  let count = 0;
  const onCall = await pageByTitle(db, organizationId, "Engineering", "On-call rotation");
  const timeOff = await pageByTitle(db, organizationId, "People", "Time off and holidays");
  if (timeOff) {
    const rotation = onCall ? `[on-call rotation](/pages/${onCall.id})` : "on-call rotation";
    await createProposal(db, {
      organizationId,
      assigneeId: mara.userId,
      kind: "page.edit",
      title: "Name the HR system in “Time off and holidays”",
      summary:
        "The booking steps say “the HR system”. New people ask which one; the onboarding notes call it Personio.",
      payload: {
        pageId: timeOff.id,
        baseVersion: timeOff.version,
        edit: {
          mode: "replace_section",
          section: "Booking time off",
          markdown: `## Booking time off

1. Agree the dates with your manager, ideally four weeks ahead for anything longer than a week.
2. Enter them in Personio. Your manager approves them there, and payroll and the team calendar update on their own.
3. If you are on the ${rotation}, arrange a swap first and note it in the on-call calendar.`,
        },
      },
      source: CLAUDE,
    });
    count++;
  }

  if (onCall) {
    await createProposal(db, {
      organizationId,
      assigneeId: mara.userId,
      kind: "page.create",
      title: "New page: On-call handover template",
      summary: "“On-call rotation” lists what a handover covers, but there is no template to copy.",
      payload: {
        spaceId: onCall.spaceId,
        parentId: onCall.id,
        title: "On-call handover template",
        markdown: `Copy this into the on-call channel on Monday at 10:00.

## Open incidents

- *Incident, robot and greenhouse:* what is being watched and by whom.

## Robots to watch

- *Robot and site:* what looks odd, and since when.

## Alerting changes

- *Rule:* what changed and why.

> [!TIP]
> Nothing to report in a section? Write “none” so the next person knows you checked.`,
      },
      source: CLAUDE,
    });
    count++;
  }
  return count;
}
