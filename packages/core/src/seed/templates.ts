import type { Database } from "@octavo/db";
import { page, pageReadReceipt, pageReadRequest, pageTemplate } from "@octavo/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { markdownToTiptap } from "../markdown.ts";
import { createPage } from "../pages.ts";
import type { Principal } from "../principal.ts";
import { askToRead, confirmRead } from "../read-requests.ts";
import type { SeedUser } from "./spaces.ts";

const DAY = 86_400_000;

/** Fernhill's own page templates. Without `space` they are offered everywhere. */
const TEMPLATES: { name: string; icon: string; space?: string; by: SeedUser["key"]; body: string }[] = [
  {
    name: "Customer visit report",
    icon: "🚜",
    by: "mara",
    body: `> [!NOTE]
> Customer and site:
>
> Date of the visit:
>
> Who was there:

## Why we went

The reason for the visit in one sentence.

## What we saw in the greenhouse

| Row | Crop | Picks per hour | Remarks |
| --- | --- | --- | --- |
|  |  |  |  |

## What the grower told us

-${" "}

## Follow-up

- [ ] Send the summary to the customer within two days
- [ ] Open a support ticket for every defect
- [ ] `,
  },
  {
    name: "Postmortem",
    icon: "🔥",
    space: "engineering",
    by: "jonas",
    body: `> [!NOTE]
> Severity:
>
> Start and end (UTC):
>
> Incident lead:

## Summary

Two or three sentences a grower would understand.

## Impact

How many robots and customers were affected, and for how long.

## Timeline

| Time (UTC) | What happened |
| --- | --- |
|  |  |

## Root cause

What made it possible, not who did it.

## What went well

-${" "}

## What we change

- [ ] Every action has one owner and a date`,
  },
];

const POLICY = {
  title: "Umgang mit KI-Assistenten",
  body: `> [!IMPORTANT]
> Kundendaten, Zugangsdaten und Gehälter gehören in keinen KI-Assistenten, auch nicht zum Ausprobieren.

## Was erlaubt ist

- Texte entwerfen, übersetzen und zusammenfassen
- Code schreiben und erklären lassen, solange ein Mensch ihn prüft
- Fragen an unser Wiki stellen

## Was nicht erlaubt ist

- Namen, Adressen oder Fotos von Kundinnen und Kunden eingeben
- Passwörter, Schlüssel oder Verträge einfügen
- Private Konten für die Arbeit nutzen

## Welche Assistenten wir nutzen

Freigegeben sind Claude und Langdock mit dem Firmenkonto. Wenn du etwas anderes brauchst, frag zuerst die IT.

## Du bleibst verantwortlich

Prüf Zahlen, Zitate und Zusagen, bevor du sie weitergibst. Was du verschickst, ist deine Aussage und nicht die der KI.`,
};

/** Company templates and one policy that Mara and Ines still have to confirm. Each is created once. */
export async function seedTemplatesAndReads(
  db: Database,
  as: (key: SeedUser["key"]) => Principal,
  spaceIds: ReadonlyMap<string, string>,
): Promise<void> {
  const jonas = as("jonas");
  const { organizationId } = jonas;
  for (const t of TEMPLATES) {
    const [existing] = await db
      .select({ id: pageTemplate.id })
      .from(pageTemplate)
      .where(and(eq(pageTemplate.organizationId, organizationId), eq(pageTemplate.name, t.name)))
      .limit(1);
    if (existing) continue;
    await db.insert(pageTemplate).values({
      organizationId,
      spaceId: t.space ? (spaceIds.get(t.space) ?? null) : null,
      name: t.name,
      icon: t.icon,
      content: markdownToTiptap(t.body),
      createdBy: as(t.by).userId,
    });
  }

  const spaceId = spaceIds.get("people");
  if (!spaceId) return;
  const [policy] = await db
    .select({ id: page.id })
    .from(page)
    .where(and(eq(page.spaceId, spaceId), eq(page.title, POLICY.title), isNull(page.deletedAt)))
    .limit(1);
  if (policy) return;
  const now = Date.now();
  const { id, version } = await createPage(db, jonas, {
    spaceId,
    title: POLICY.title,
    icon: "🤖",
    markdown: POLICY.body,
    status: "published",
  });
  const at = new Date(now - 3 * DAY);
  await db.update(page).set({ createdAt: at, updatedAt: at, publishedAt: at }).where(eq(page.id, id));
  await askToRead(db, jonas, id, {
    everyone: true,
    subjects: [{ type: "user", id: jonas.userId }],
    dueOn: new Date(now + 5 * DAY).toISOString().slice(0, 10),
  });
  await db
    .update(pageReadRequest)
    .set({ createdAt: new Date(now - 2 * DAY), updatedAt: new Date(now - 2 * DAY) })
    .where(eq(pageReadRequest.pageId, id));
  for (const [key, hours] of [
    ["jonas", 46],
    ["theo", 20],
  ] as const) {
    const reader = as(key);
    await confirmRead(db, reader, id, { version });
    await db
      .update(pageReadReceipt)
      .set({ readAt: new Date(now - hours * 3_600_000) })
      .where(and(eq(pageReadReceipt.pageId, id), eq(pageReadReceipt.userId, reader.userId)));
  }
}
