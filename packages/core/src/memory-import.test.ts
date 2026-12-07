import { describe, expect, it } from "vite-plus/test";
import { deriveTitle, parseMemoryImport } from "./memory-import.ts";

const titles = (input: string) => parseMemoryImport(input).entries.map((e) => e.title);

describe("deriveTitle", () => {
  it("takes the first sentence without end punctuation or a repeated subject", () => {
    expect(deriveTitle("User prefers concise answers. Uses bullet points.")).toBe("Prefers concise answers");
    expect(deriveTitle("Der Nutzer arbeitet bei der Stadtwerke AG. Er leitet IT.")).toBe(
      "Arbeitet bei der Stadtwerke AG",
    );
    expect(deriveTitle("**Prefers** [dark mode](https://example.com)!")).toBe("Prefers dark mode");
  });

  it("does not stop at abbreviations", () => {
    expect(deriveTitle("Nutzt z. B. Excel und Power BI. Mag Kaffee.")).toBe("Nutzt z. B. Excel und Power BI");
    expect(deriveTitle("Works with Dr. Weber on e.g. the pricing model. Weekly.")).toBe(
      "Works with Dr. Weber on e.g. the pricing model",
    );
  });

  it("cuts long titles at a word", () => {
    const title = deriveTitle(
      "Is responsible for the migration of the warehouse management system from the old on-premise installation to the cloud",
    );
    expect(title.length).toBeLessThanOrEqual(82);
    expect(title.endsWith(" …")).toBe(true);
    expect(title).toMatch(/^Is responsible for the migration/);
  });

  it("uses the first non-empty line and capitalises it", () => {
    expect(deriveTitle("\n\n- arbeitet remote aus Leipzig\n- zweite Zeile")).toBe(
      "Arbeitet remote aus Leipzig",
    );
    expect(deriveTitle("")).toBe("");
  });
});

describe("parseMemoryImport: ChatGPT saved memories", () => {
  it("reads lines copied from the settings screen, dropping UI words", () => {
    const pasted = [
      "Saved memories",
      "Is a product manager at a logistics company in Hamburg.",
      "Delete",
      "Prefers concise answers with bullet points.",
      "Delete",
      "Is learning Rust in their spare time.",
      "Has a dog named Bruno.",
      "",
    ].join("\r\n");
    const result = parseMemoryImport(pasted);
    expect(result.format).toBe("lines");
    expect(result.entries.map((e) => e.content)).toEqual([
      "Is a product manager at a logistics company in Hamburg.",
      "Prefers concise answers with bullet points.",
      "Is learning Rust in their spare time.",
      "Has a dog named Bruno.",
    ]);
    expect(result.entries[0]).toMatchObject({
      title: "Is a product manager at a logistics company in Hamburg",
      kind: null,
      tags: [],
      section: null,
    });
  });

  it("reads German memories, one per line", () => {
    const pasted = `Arbeitet als Teamleiterin im Kundenservice bei einem Energieversorger.
Bevorzugt Antworten auf Deutsch, kurz und mit Beispielen.
Nutzt Excel und Power BI für Auswertungen.
Löschen`;
    expect(titles(pasted)).toEqual([
      "Arbeitet als Teamleiterin im Kundenservice bei einem Energieversorger",
      "Bevorzugt Antworten auf Deutsch, kurz und mit Beispielen",
      "Nutzt Excel und Power BI für Auswertungen",
    ]);
  });

  it("reads the list ChatGPT writes when asked what it remembers, without the intro as a tag", () => {
    const answer = `Here is what I remember about you:

- You work as a data analyst at Acme.
- You prefer Python over R.
  - Especially pandas and polars.
- You're planning a trip to Japan in April.

Let me know if you want me to forget anything.`;
    const result = parseMemoryImport(answer);
    expect(result.format).toBe("list");
    expect(result.entries.map((e) => e.content)).toEqual([
      "You work as a data analyst at Acme.",
      "You prefer Python over R.\n  - Especially pandas and polars.",
      "You're planning a trip to Japan in April.",
      "Let me know if you want me to forget anything.",
    ]);
    expect(result.entries.every((e) => e.tags.length === 0)).toBe(true);
  });
});

describe("parseMemoryImport: Claude memory", () => {
  it("reads sections of paragraphs and tags each entry with its section", () => {
    const summary = `**Work context**

Luca builds a wiki product called Octavo with a small team. He owns the backend and the docs.

**Personal context**

Lives in Germany; writes in German and English.

**Top of mind**

Currently working on GDPR features for AI memory: export, erasure and retention.
Wants the import to be deterministic.`;
    const result = parseMemoryImport(summary);
    expect(result.format).toBe("paragraphs");
    expect(result.entries).toHaveLength(3);
    expect(result.entries.map((e) => e.tags)).toEqual([
      ["work-context"],
      ["personal-context"],
      ["top-of-mind"],
    ]);
    expect(result.entries[0]).toMatchObject({
      title: "Luca builds a wiki product called Octavo with a small team",
      section: "Work context",
    });
    expect(result.entries[2]?.content).toContain("Wants the import to be deterministic.");
  });

  it("reads Markdown headings in German", () => {
    const exported = `## Arbeit & Rolle

Leitet seit 2024 das Plattform-Team (sechs Personen) und berichtet an die CTO.

## Vorlieben

Mag Entscheidungsvorlagen mit höchstens einer Seite, Empfehlung zuerst.`;
    const result = parseMemoryImport(exported);
    expect(result.entries.map((e) => [e.title, e.tags])).toEqual([
      ["Leitet seit 2024 das Plattform-Team (sechs Personen) und berichtet an die CTO", ["arbeit-rolle"]],
      ["Mag Entscheidungsvorlagen mit höchstens einer Seite, Empfehlung zuerst", ["vorlieben"]],
    ]);
  });
});

describe("parseMemoryImport: Markdown lists", () => {
  it("keeps nested items and wrapped lines with their entry, headings as tags", () => {
    const list = `# Was ich über dich weiß

## Arbeit
- Leitet das Team „Plattform“ (6 Personen).
- Bevorzugt Entscheidungsvorlagen mit max. einer Seite.
  - Immer mit Empfehlung am Anfang.
  - Zahlen mit Vorjahr.

## Werkzeuge
* Nutzt Linear für Tickets
  und Octavo für die Doku.
1. Schreibt Commit-Messages auf Englisch`;
    const result = parseMemoryImport(list);
    expect(result.format).toBe("list");
    expect(result.entries.map((e) => e.content)).toEqual([
      "Leitet das Team „Plattform“ (6 Personen).",
      "Bevorzugt Entscheidungsvorlagen mit max. einer Seite.\n  - Immer mit Empfehlung am Anfang.\n  - Zahlen mit Vorjahr.",
      "Nutzt Linear für Tickets\nund Octavo für die Doku.",
      "Schreibt Commit-Messages auf Englisch",
    ]);
    expect(result.entries.map((e) => e.tags)).toEqual([["arbeit"], ["arbeit"], ["werkzeuge"], ["werkzeuge"]]);
  });

  it("uses a short intro line as the section", () => {
    const result = parseMemoryImport("Work:\n- Uses Jira\n- On call every 4th week\n\nHome:\n- Two kids");
    expect(result.entries.map((e) => [e.content, e.section])).toEqual([
      ["Uses Jira", "Work"],
      ["On call every 4th week", "Work"],
      ["Two kids", "Home"],
    ]);
  });

  it("treats a single bullet as a list, but not a numbered line inside prose", () => {
    expect(parseMemoryImport("- Prefers tea").entries).toHaveLength(1);
    const prose = parseMemoryImport(
      "We agreed on the plan in the meeting and the\n2. quarter numbers come later, once the\naudit is done.",
    );
    expect(prose.format).toBe("paragraphs");
    expect(prose.entries).toHaveLength(1);
  });
});

describe("parseMemoryImport: JSON", () => {
  it("reads an array of strings", () => {
    const result = parseMemoryImport('["Prefers dark mode", "Lives in Berlin", "", 42]');
    expect(result.format).toBe("json");
    expect(result.entries.map((e) => e.content)).toEqual(["Prefers dark mode", "Lives in Berlin"]);
  });

  it("reads objects with title, content, kind and tags", () => {
    const result = parseMemoryImport(
      JSON.stringify([
        {
          title: "Style",
          content: "Short answers, decision first.",
          kind: "preference",
          tags: ["Writing", "#Style"],
        },
        { text: "Uses Postgres 17 in production", type: "FACT", labels: "infra, db" },
        { name: "Only a name" },
        { kind: "status" },
      ]),
    );
    expect(result.entries).toEqual([
      {
        title: "Style",
        content: "Short answers, decision first.",
        kind: "preference",
        tags: ["writing", "style"],
        section: null,
      },
      {
        title: "Uses Postgres 17 in production",
        content: "Uses Postgres 17 in production",
        kind: "fact",
        tags: ["infra", "db"],
        section: null,
      },
      { title: "Only a name", content: "Only a name", kind: null, tags: [], section: null },
    ]);
  });

  it("finds the list in a wrapper object and reads key-value maps", () => {
    expect(
      parseMemoryImport('{"version": 1, "memories": [{"memory": "Works in Lund"}]}').entries.map(
        (e) => e.content,
      ),
    ).toEqual(["Works in Lund"]);
    expect(parseMemoryImport('{"Role": "Product manager", "City": "Berlin"}').entries).toMatchObject([
      { title: "Role", content: "Role: Product manager" },
      { title: "City", content: "City: Berlin" },
    ]);
  });

  it("falls back to text when JSON is broken or has no list", () => {
    expect(parseMemoryImport("[not json").format).not.toBe("json");
    expect(parseMemoryImport('{"a": {"b": 1}}').format).not.toBe("json");
  });
});

describe("parseMemoryImport: edges", () => {
  it("returns nothing for empty input or only UI words", () => {
    expect(parseMemoryImport("").entries).toEqual([]);
    expect(parseMemoryImport("  \n\n ").entries).toEqual([]);
    expect(parseMemoryImport("Delete\nLöschen\nManage memories").entries).toEqual([]);
  });

  it("strips a byte order mark and zero-width characters", () => {
    const bom = String.fromCharCode(0xfeff);
    const zw = String.fromCharCode(0x200b);
    expect(parseMemoryImport(`${bom}- Pre${zw}fers tea`).entries[0]?.content).toBe("Prefers tea");
  });

  it("is fast on large input", () => {
    const big = Array.from({ length: 5_000 }, (_, i) => `- Entry number ${i} about something.`).join("\n");
    const started = performance.now();
    expect(parseMemoryImport(big).entries).toHaveLength(5_000);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe("parseMemoryImport: empty items and linear time", () => {
  it("drops empty list items instead of appending them to the entry above", () => {
    const result = parseMemoryImport("- Prefers tea\n- \n-\n  - \n- Lives in Lund\n1. ");
    expect(result.entries.map((e) => e.content)).toEqual(["Prefers tea", "Lives in Lund"]);
  });

  const SIZE = 400_000;
  const spaces = " ".repeat(SIZE);
  it.each([
    ["a heading with trailing spaces", `# a${spaces}b`],
    ["a heading made of hashes", `# ${"#".repeat(SIZE)}x`],
    ["a bold heading candidate", `**a${spaces}b`],
    ["a bold line", `**${"a".repeat(SIZE)}**`],
    ["trailing spaces before a letter", `- a\n- x${spaces}y`],
    ["opening brackets", "[".repeat(SIZE)],
    ["image brackets", "![".repeat(SIZE / 2)],
    ["wiki brackets", "[[".repeat(SIZE / 2)],
    ["angle brackets", "<".repeat(SIZE)],
    ["link targets", "[a](".repeat(SIZE / 4)],
    ["a bullet list of brackets", `- a\n- ${"[".repeat(SIZE)}`],
    ["sentence ends", ". ".repeat(SIZE / 2)],
    ["abbreviation-like dots", "a.".repeat(SIZE / 2)],
    ["punctuation before a letter", `${"., ".repeat(SIZE / 3)}x`],
    ["a bullet followed by spaces", `-${spaces}`],
    ["many short lines", "x\n".repeat(SIZE / 2)],
    ["many empty bullets", "- \n".repeat(SIZE / 3)],
  ])("is linear for %s (400k characters)", (_, input) => {
    const started = performance.now();
    parseMemoryImport(input);
    deriveTitle(input);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
