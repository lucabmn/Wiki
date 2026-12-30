import type { Database } from "@octavo/db";
import { inboxNotice } from "@octavo/db/schema";
import { dateHref, personToken } from "../chips.ts";
import type { PageNoticeData } from "../notices.ts";
import { USERS } from "./spaces.ts";

/*
 * What is to do at Fernhill: checklists added to a few demo pages. `(person:mara)` becomes a person,
 * `(day:-2)` the day two days ago, so the task list has something overdue, due today and coming up.
 */
const CHECKLISTS: Record<string, string> = {
  "sales-hofmann": `## Nächste Schritte

- [x] Termin für den Saisonrückblick abstimmen (person:mara) (day:-4)
- [ ] Angebot für 18 Roboter vorbereiten (person:mara) (day:2)
- [ ] Paprika-Messwerte der letzten vier Wochen zusammenstellen (person:ines) (day:4)`,
  "sales-events": `## To do

- [ ] Confirm the booth size for GreenTech (person:mara) (day:0)
- [ ] Book hotel rooms in Berlin (person:theo) (day:-1)
- [ ] Ask the Fleet squad for a demo build (person:jonas) (day:18)
- [ ] Decide who presents at Fruit Logistica (person:mara)`,
  "eng-postmortem-broker": `## Still open

- [ ] Finish the runbook for a full broker disk (person:jonas) (day:-3)
- [ ] Walk the on-call engineers through the runbook (person:ines) (day:6)`,
  "eng-release": `## Next release

- [x] Freeze the release branch (person:ines) (day:-2)
- [ ] Check the changelog with Support (person:ines) (day:0)
- [ ] Approve the rollout to everyone (person:mara) (day:5)`,
  "people-hiring": `## Open points

- [ ] Update the work sample for the new simulator (person:jonas) (day:9)
- [ ] Collect feedback on the scorecards (person:ines)

(person:mara), can you confirm the referral amount for next year?`,
};

const MENTION = { page: "people-hiring", from: "ines", to: "mara" } as const;

/** A demo page's Markdown with its checklist, people and days filled in. */
export function withChecklist(key: string, body: string, userIds: Map<string, string>, now: number): string {
  const checklist = CHECKLISTS[key];
  if (!checklist) return body;
  const resolved = checklist
    .replace(/\(person:([a-z]+)\)/g, (_, who: string) => {
      const name = USERS.find((u) => u.key === who)?.name;
      const id = userIds.get(who);
      if (!name || !id) throw new Error(`Seed task names unknown person "${who}"`);
      return personToken({ id, name });
    })
    .replace(/\(day:(-?\d+)\)/g, (_, offset: string) => {
      const date = new Date(now + Number(offset) * 86_400_000);
      const text = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(date);
      return `[${text}](${dateHref(date.toISOString().slice(0, 10))})`;
    });
  return `${body}\n\n${resolved}`;
}

/** The notice that goes with the mention above; pages are written directly, so nobody was told. */
export async function seedMentionNotice(
  db: Database,
  organizationId: string,
  pageIds: Map<string, string>,
  userIds: Map<string, string>,
  now: number,
) {
  const pageId = pageIds.get(MENTION.page);
  const userId = userIds.get(MENTION.to);
  if (!pageId || !userId) return;
  const at = new Date(now - 2 * 3_600_000);
  const data: PageNoticeData = { pageId, actor: USERS.find((u) => u.key === MENTION.from)?.name ?? "" };
  await db
    .insert(inboxNotice)
    .values({
      organizationId,
      userId,
      kind: "page.mention",
      key: `page.mention:${pageId}`,
      count: 1,
      data,
      createdAt: at,
      updatedAt: at,
    })
    .onConflictDoNothing();
}
