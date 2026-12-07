import type { Database } from "@octavo/db";
import { type MemoryKind, memberSettings, page, pageVersion } from "@octavo/db/schema";
import { eq } from "drizzle-orm";
import { createPage } from "../pages.ts";
import type { Principal } from "../principal.ts";
import { ensurePersonalSpace } from "../spaces.ts";

const DAY = 86_400_000;

type SeedNote = {
  title: string;
  /** Markdown; `[[Title]]` links to wiki pages and other notes. */
  body: string;
  /** Last update. */
  daysAgo: number;
  /** Creation; default two days before the last update. */
  createdDaysAgo?: number;
  /** Memories only. */
  kind?: MemoryKind;
  /** Memories only: how often an AI client read it in full (the last time within the last few days). */
  reads?: number;
  /** Memories only. */
  tags?: string[];
  pinned?: boolean;
  /** Memories only: expires this many days from now. */
  expiresInDays?: number;
  children?: SeedNote[];
};

/** Mara's own notes, written in the app. */
const NOTES: SeedNote[] = [
  {
    title: "Board meeting prep, Q1",
    daysAgo: 2,
    body: `## Agenda I want
1. Fern-3 fleet numbers: 212 robots in the field, 94.1% uptime in February.
2. Hiring plan for perception (3 roles) and support (2 roles).
3. Pricing change for the orchard tier, see [[Pricing and packaging]].

## Questions I expect
- Why did the [[ADR 012: Move robot telemetry to MQTT]] migration slip by three weeks? Answer: the broker load tests, not the robots.
- What happens if a large customer churns? Two farms make up 18% of revenue.

## To do before Thursday
- [ ] Ask Jonas for the incident count since January
- [ ] Get the support backlog trend from Ines
- [x] Send the deck draft to Annika`,
  },
  {
    title: "1:1 notes",
    daysAgo: 4,
    body: "Running notes from my 1:1s. One sub-page per person.",
    children: [
      {
        title: "1:1 Jonas",
        daysAgo: 4,
        body: `## 2026-11-24
- Platform team is stretched; on-call load went up after the MQTT switch. Revisit the [[On-call rotation]] in January.
- He wants to move release trains from weekly to every two weeks. I am not convinced yet, ask for data.

## 2026-11-10
- Career: interested in a head of engineering role within a year. Pair him with an external mentor.`,
      },
      {
        title: "1:1 Ines",
        daysAgo: 9,
        body: `## 2026-11-19
- Support backlog is down to 41 open tickets from 70.
- She proposes a self-service status page for stalled robots, building on [[Troubleshooting a stalled robot]].
- Wants budget for a support conference in March: yes, from the learning budget.`,
      },
    ],
  },
  {
    title: "Ideas for 2027",
    daysAgo: 12,
    body: `Loose ideas, not ready to share.

- A harvest-season "war room" rota so customers always reach a human within 15 minutes.
- Bundle the perception upgrade into the orchard tier instead of selling it separately.
- Open a small office near the Valencia pilot farms.
- Write down how we decide on pricing; today it lives in my head and in [[Pricing and packaging]].`,
  },
  {
    title: "Telefonat Hofmann, Erweiterung 2027",
    daysAgo: 5,
    body: `Klaus Hofmann hat angerufen. Kurz notiert:

- Er will 2027 auf 18 Roboter gehen, aber nur, wenn wir bei Paprika mindestens 85 % des Plans schaffen.
- Er fragt nach einem Preis unter 1.800 Euro pro Roboter und Monat für die zusätzlichen sechs. Mehr als 10 % Rabatt nur mit Gegenleistung: Referenzbesuche für andere Grower.
- Jonas fragen, ob das Perception-Update für dichte Paprikapflanzen bis März fertig ist.

Siehe [[Kunde: Gärtnerei Hofmann]].`,
  },
];

/** What Claude kept about Mara across conversations. */
const MEMORIES: SeedNote[] = [
  {
    title: "Mara: role and responsibilities",
    daysAgo: 30,
    createdDaysAgo: 44,
    kind: "fact",
    reads: 9,
    tags: ["team"],
    body: `Mara Lindqvist is co-founder and CEO of Fernhill Robotics. She owns fundraising, the board, pricing and senior hiring. Engineering reports to her through Jonas Becker; support is led by Ines Duarte. The rest of the team is in [[Who's who]].`,
  },
  {
    title: "Answer and writing preferences",
    daysAgo: 21,
    createdDaysAgo: 42,
    kind: "preference",
    reads: 14,
    tags: ["writing"],
    pinned: true,
    body: `- Answers short and direct, decision first, then the reasons.
- Bullet points over long paragraphs; tables for comparisons.
- English for anything that goes to the board, German is fine for quick questions.
- No marketing language in internal documents.`,
  },
  {
    title: "Board reporting format",
    daysAgo: 14,
    createdDaysAgo: 37,
    kind: "howto",
    reads: 3,
    tags: ["board", "writing"],
    body: `The board gets one page per quarter: fleet size, uptime, ARR, burn, hiring, top three risks. Numbers always with the previous quarter next to them. Mara drafts it herself and asks for a review of wording, not of numbers.`,
  },
  {
    title: "Ongoing: orchard tier pricing change",
    daysAgo: 3,
    createdDaysAgo: 23,
    kind: "status",
    reads: 6,
    tags: ["pricing"],
    body: `Status as of the last conversation: Mara wants to raise the orchard tier from 1,450 EUR to 1,600 EUR per robot and month from April, and include the perception upgrade. Open question is how to handle the two largest farms (grandfathering for 6 months is the favourite). Current packaging is in [[Pricing and packaging]]; objections to expect are in [[Handling common objections]].`,
  },
  {
    title: "Decision: release cadence stays weekly for now",
    daysAgo: 6,
    createdDaysAgo: 10,
    kind: "decision",
    reads: 2,
    tags: ["engineering"],
    body: `Mara decided to keep weekly release trains until the end of harvest season (decided in a conversation on 2026-11-27). Reason: customers expect fast fixes during harvest and the [[Release process]] works. Jonas's proposal for a two-week cadence is to be revisited in February with incident data.`,
  },
  {
    title: "Mara: travel preferences",
    daysAgo: 18,
    createdDaysAgo: 33,
    kind: "preference",
    reads: 1,
    tags: ["travel"],
    body: `- Train over flights for anything up to six hours, also between Utrecht and Lund (night train).
- Hotels within walking distance of the station; no chains with loyalty programmes needed.
- Vegetarian. Mention it when booking dinners with customers.
- Receipts go in the same week, see [[Reisekosten und Spesen]].`,
  },
  {
    title: "Valencia office idea: where it stands",
    daysAgo: 9,
    createdDaysAgo: 16,
    kind: "status",
    body: `Mara is exploring a small office near the Valencia pilot farms for 2027 (three to five people: two technicians, one support, maybe sales). Not decided. Blockers: Spanish employment contracts and finding a technician lead who speaks Spanish. Next step: talk to two farms about a support contract that would justify local staff.`,
  },
  {
    title: "Pitfall: grower dashboard figures lag a day",
    daysAgo: 27,
    createdDaysAgo: 27,
    kind: "pitfall",
    reads: 2,
    body: `Picked-kilogram figures in the [[Grower dashboard guide|grower dashboard]] are a day behind, because the robots upload overnight. Mara once quoted yesterday's total to a grower as today's. When she asks for same-day numbers, say they come from the robot export, not the dashboard.`,
  },
  {
    title: "How Mara prepares a customer visit",
    daysAgo: 12,
    createdDaysAgo: 20,
    kind: "howto",
    reads: 4,
    body: `1. Pull the open tickets of the farm and the last two months of uptime.
2. Check the [[Customer onboarding checklist]] for anything still open.
3. One printed page with the [[Our pitch in one page]] numbers updated for that farm.
4. Ask Ines who on the support team knows the site best and bring them along if possible.`,
  },
  {
    title: "Pitfall: expense claims only in euros",
    daysAgo: 1,
    createdDaysAgo: 1,
    kind: "pitfall",
    tags: ["travel"],
    body: `The expense tool rejects claims in other currencies without an error message; the claim just never shows up for approval. Convert first, as described in [[Expense claims]], and attach the card statement.`,
  },
  {
    title: "Handoff: orchard tier pricing memo",
    daysAgo: 3,
    createdDaysAgo: 3,
    kind: "handoff",
    tags: ["pricing"],
    expiresInDays: 87,
    body: `**Done:** drafted the pricing memo for the board (1,600 EUR per robot and month from April, perception upgrade included) and listed the expected objections.

**Learned:** the two largest farms renew in May; Mara prefers 6 months of grandfathering over a discount.

**Next steps:** check the memo wording with Ines (support cost per robot), then add the numbers to the Q1 board page.`,
  },
];

/** Jonas's own notes: never visible to anyone else, including Mara (who owns the workspace). */
const JONAS_NOTES: SeedNote[] = [
  {
    title: "Salary review thoughts",
    daysAgo: 7,
    body: `For the October round. Not for sharing.

- Two platform engineers are below the middle of their band; propose 6% for both.
- The on-call allowance of 350 euros per week is too low compared with the market; suggest 450 to Mara.
- Pricing of the orchard tier is not my call, but the support cost per robot went up after the MQTT migration.`,
  },
  {
    title: "Rollout plan for the new safety firmware",
    daysAgo: 3,
    body: `Draft, not agreed yet: safety firmware 2.4 to the Lab ring on 12 January, Friends on 19 January, everyone from 2 February. Error code S422 should disappear with it.`,
  },
];

/** Seeds the private spaces once: Mara's notes and Claude's memory of her, and a few notes of Jonas. */
export async function seedPrivateNotes(db: Database, mara: Principal, jonas: Principal): Promise<number> {
  // Memory is opt-in; Mara turned it on (the demo shows what it looks like in use).
  await db
    .insert(memberSettings)
    .values({ organizationId: mara.organizationId, userId: mara.userId, aiMemoryEnabled: true })
    .onConflictDoUpdate({
      target: [memberSettings.organizationId, memberSettings.userId],
      set: { aiMemoryEnabled: true },
    });
  let count = await seedNotesOf(db, mara, NOTES, MEMORIES);
  count += await seedNotesOf(db, jonas, JONAS_NOTES, []);
  return count;
}

/** One person's private space, only when it is still empty. */
async function seedNotesOf(
  db: Database,
  owner: Principal,
  notes: SeedNote[],
  memories: SeedNote[],
): Promise<number> {
  const personal = await ensurePersonalSpace(db, owner);
  const [existing] = await db
    .select({ id: page.id })
    .from(page)
    .where(eq(page.spaceId, personal.id))
    .limit(1);
  if (existing) return 0;

  const viaClaude: Principal = {
    ...owner,
    via: "oauth",
    client: "Claude",
    actorLabel: `${owner.actorLabel} via Claude`,
  };
  const now = Date.now();
  let count = 0;
  const add = async (note: SeedNote, author: Principal, isMemory: boolean, parentId: string | null) => {
    const row = await createPage(db, author, {
      spaceId: personal.id,
      parentId,
      title: note.title,
      markdown: note.body,
      isMemory,
      memoryKind: note.kind ?? null,
      ...(isMemory && note.tags ? { memoryTags: note.tags } : {}),
      ...(isMemory && note.expiresInDays
        ? { expiresAt: new Date(Date.now() + note.expiresInDays * DAY) }
        : {}),
    });
    const jitter = () => Math.round(Math.random() * 6 * 3_600_000);
    const at = new Date(now - note.daysAgo * DAY - jitter());
    const createdAt =
      note.createdDaysAgo === undefined
        ? new Date(at.getTime() - 2 * DAY)
        : new Date(Math.min(now - note.createdDaysAgo * DAY - jitter(), at.getTime()));
    const reads = isMemory && note.reads ? note.reads : 0;
    await db
      .update(page)
      .set({
        createdAt,
        updatedAt: at,
        publishedAt: at,
        ...(isMemory ? { aiEditedAt: at } : {}),
        ...(isMemory && note.pinned ? { memoryPinned: true } : {}),
        ...(reads
          ? { memoryReadCount: reads, memoryReadAt: new Date(now - (reads % 4) * DAY - jitter()) }
          : {}),
      })
      .where(eq(page.id, row.id));
    await db.delete(pageVersion).where(eq(pageVersion.pageId, row.id));
    count++;
    for (const child of note.children ?? []) await add(child, author, isMemory, row.id);
  };
  for (const note of notes) await add(note, owner, false, null);
  for (const memory of memories) await add(memory, viaClaude, true, null);
  return count;
}
