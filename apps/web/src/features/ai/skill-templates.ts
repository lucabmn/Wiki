import { getLocale } from "@octavo/i18n/locale";

/** Starting points for skills, in the reader's language: they become a normal page people rewrite. */
export type SkillTemplate = { key: string; title: string; description: string; markdown: string };

const DE: SkillTemplate[] = [
  {
    key: "quote",
    title: "Angebot schreiben",
    description:
      "Wenn jemand ein Angebot, einen Kostenvoranschlag oder ein Preisbeispiel für einen Kunden braucht",
    markdown: `## Vorher klären

- Wer ist der Kunde, und was genau braucht er?
- Bis wann soll geliefert oder ausgeführt werden?
- Fehlt etwas davon, erst nachfragen.

## So gehst du vor

1. Such im Wiki nach Preisen, Rabatten und Lieferzeiten. Erfinde keine Zahlen.
2. Schreib das Angebot mit dem Aufbau unten.
3. Liste am Ende auf, was noch geprüft werden muss.

## Aufbau

1. Anrede und ein Satz zum Bedarf des Kunden
2. Leistungen als Tabelle: Position, Menge, Einzelpreis, Summe
3. Liefer- oder Ausführungstermin
4. Zahlungsbedingungen und Gültigkeit
5. Ansprechperson

## Wichtig

- Preise nur aus dem Wiki übernehmen und die Seite nennen.
- Rabatte nur, wenn sie im Wiki erlaubt sind.`,
  },
  {
    key: "complaint",
    title: "Reklamation beantworten",
    description: "Wenn sich ein Kunde beschwert oder etwas reklamiert und eine Antwort braucht",
    markdown: `## So gehst du vor

1. Fass das Problem in einem Satz zusammen.
2. Such im Wiki nach den Regeln zu Garantie, Rückgabe und Kulanz.
3. Schreib eine Antwort mit dem Aufbau unten.
4. Sag, wer im Haus Bescheid wissen muss.

## Aufbau der Antwort

1. Für die Nachricht danken und das Problem in eigenen Worten nennen
2. Bedauern ausdrücken, ohne Schuld zuzugeben oder abzustreiten
3. Den nächsten Schritt und einen Termin nennen
4. Ansprechperson mit Durchwahl

## Wichtig

- Keine Erstattung zusagen, die nicht im Wiki steht.
- Freundlich und kurz, keine Textbausteine.`,
  },
  {
    key: "minutes",
    title: "Besprechung zusammenfassen",
    description: "Wenn jemand Notizen oder ein Transkript einer Besprechung in ein Protokoll verwandeln will",
    markdown: `## Aufbau des Protokolls

1. **Thema, Datum, Teilnehmende**
2. **Entscheidungen**: je ein Satz
3. **Aufgaben** als Tabelle: Was, Wer, Bis wann
4. **Offene Fragen**

## Wichtig

- Nur festhalten, was wirklich gesagt wurde.
- Fehlt bei einer Aufgabe der Name oder das Datum, „offen“ eintragen.
- Persönliche Bemerkungen weglassen.
- Höchstens eine Seite.`,
  },
  {
    key: "email",
    title: "E-Mail in unserem Ton",
    description: "Wenn jemand eine E-Mail an Kunden, Lieferanten oder Partner schreiben oder verbessern will",
    markdown: `## Unser Ton

- Klar, freundlich und auf den Punkt
- Kurze Sätze, keine Floskeln
- Die wichtigste Information steht im ersten Satz

## So gehst du vor

1. Klär, an wen die Mail geht und was die Person danach tun soll.
2. Schreib einen Betreff, der das Anliegen nennt.
3. Halte dich an die Anrede aus dem Firmenprofil.
4. Schließ mit einem klaren nächsten Schritt.

## Beispiel

> Guten Tag Frau Berger,
>
> Ihre Bestellung ist fertig und kann ab Dienstag abgeholt werden. Passt Ihnen 10 Uhr?`,
  },
  {
    key: "job",
    title: "Stellenanzeige schreiben",
    description: "Wenn eine Stelle ausgeschrieben oder eine Stellenanzeige überarbeitet werden soll",
    markdown: `## Vorher klären

- Titel der Stelle, Umfang, Ort und Startdatum
- Die drei wichtigsten Aufgaben
- Was jemand können muss und was man lernen kann

## Aufbau

1. Ein Satz, warum es die Stelle gibt
2. Aufgaben, höchstens fünf Punkte
3. Was du mitbringst, höchstens vier Punkte
4. Was wir bieten: nur, was im Wiki steht
5. So bewirbst du dich

## Wichtig

- Für alle Geschlechter schreiben und nichts zu Alter oder Herkunft verlangen.
- Gehaltsangaben nur nach Rückfrage.`,
  },
  {
    key: "onboarding",
    title: "Neue Mitarbeitende einarbeiten",
    description: "Wenn jemand neu anfängt und einen Einarbeitungsplan oder Antworten zum Start braucht",
    markdown: `## So gehst du vor

1. Frag nach Rolle, Startdatum und Ansprechperson.
2. Such im Wiki die passenden Seiten zu Team, Werkzeugen und Abläufen.
3. Erstell einen Plan mit dem Aufbau unten und verlink die Seiten.

## Aufbau des Plans

| Zeitraum | Ziel | Seiten zum Lesen |
| --- | --- | --- |
| Tag 1 | Zugänge und Team kennenlernen |  |
| Woche 1 | Die wichtigsten Abläufe mitmachen |  |
| Monat 1 | Eine Aufgabe selbst übernehmen |  |

## Wichtig

- Fehlt eine Seite, das als fehlendes Wissen melden.`,
  },
];

const EN: SkillTemplate[] = [
  {
    key: "quote",
    title: "Write a quote",
    description: "When someone needs a quote, an estimate or an example price for a customer",
    markdown: `## Clarify first

- Who is the customer, and what exactly do they need?
- When should it be delivered or done?
- If any of this is missing, ask before you write.

## Steps

1. Search the wiki for prices, discounts and lead times. Never make up numbers.
2. Write the quote with the structure below.
3. End with a list of what still needs checking.

## Structure

1. Greeting and one sentence on what the customer needs
2. Items as a table: item, quantity, unit price, total
3. Delivery or completion date
4. Payment terms and how long the quote is valid
5. Contact person

## Important

- Take prices from the wiki only and name the page.
- Give discounts only when the wiki allows them.`,
  },
  {
    key: "complaint",
    title: "Answer a complaint",
    description: "When a customer complains or reports a problem and needs an answer",
    markdown: `## Steps

1. Sum up the problem in one sentence.
2. Search the wiki for the rules on warranty, returns and goodwill.
3. Write an answer with the structure below.
4. Say who in the company needs to know.

## Structure of the answer

1. Thank them for the message and name the problem in your own words
2. Say you are sorry it happened, without accepting or denying fault
3. Name the next step and a date
4. Contact person with a direct number

## Important

- Do not promise a refund that the wiki does not allow.
- Friendly and short, no stock phrases.`,
  },
  {
    key: "minutes",
    title: "Summarise a meeting",
    description: "When someone wants to turn meeting notes or a transcript into minutes",
    markdown: `## Structure of the minutes

1. **Topic, date, people**
2. **Decisions**: one sentence each
3. **Tasks** as a table: what, who, by when
4. **Open questions**

## Important

- Only write down what was really said.
- When a task has no name or date, write "open".
- Leave out personal remarks.
- One page at most.`,
  },
  {
    key: "email",
    title: "Email in our tone",
    description: "When someone wants to write or improve an email to customers, suppliers or partners",
    markdown: `## Our tone

- Clear, friendly and to the point
- Short sentences, no filler
- The most important information comes first

## Steps

1. Clarify who gets the email and what they should do next.
2. Write a subject line that says what it is about.
3. Use the form of address from the company profile.
4. End with a clear next step.

## Example

> Hello Ms Berger,
>
> Your order is ready to collect from Tuesday. Would 10 o'clock suit you?`,
  },
  {
    key: "job",
    title: "Write a job ad",
    description: "When a position should be advertised or a job ad needs a rewrite",
    markdown: `## Clarify first

- Job title, hours, place and start date
- The three most important tasks
- What someone must know and what they can learn

## Structure

1. One sentence on why the job exists
2. Tasks, five points at most
3. What you bring, four points at most
4. What we offer: only what the wiki says
5. How to apply

## Important

- Write for everyone and ask nothing about age or origin.
- Mention pay only after checking.`,
  },
  {
    key: "onboarding",
    title: "Onboard a new colleague",
    description: "When someone starts and needs an onboarding plan or answers for the first weeks",
    markdown: `## Steps

1. Ask for the role, the start date and the contact person.
2. Search the wiki for the pages on the team, the tools and the way you work.
3. Make a plan with the structure below and link the pages.

## Structure of the plan

| When | Goal | Pages to read |
| --- | --- | --- |
| Day 1 | Accounts and meeting the team |  |
| Week 1 | Take part in the main routines |  |
| Month 1 | Own a first task |  |

## Important

- When a page is missing, report it as missing knowledge.`,
  },
];

export const skillTemplates = () => (getLocale() === "de" ? DE : EN);
