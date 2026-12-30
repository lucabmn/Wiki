import { personToken, splitPeople } from "@octavo/core/chips";

/*
 * While someone writes, a comment shows people as `@Name`; it is stored with their ids (`personToken`). The
 * draft remembers whom each name stands for.
 */

export type Named = { id: string; name: string };
export type Draft = { text: string; people: Named[] };

/** The name as it stands in the text; the token form allows no brackets. */
export const draftName = (name: string) => name.replace(/[[\]\s]+/g, " ").trim();

export function toDraft(body: string): Draft {
  const people = new Map<string, Named>();
  const text = splitPeople(body)
    .map((part) => {
      if (part.type === "text") return part.text;
      people.set(part.id, { id: part.id, name: part.name });
      return `@${part.name}`;
    })
    .join("");
  return { text, people: [...people.values()] };
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function toBody({ text, people }: Draft): string {
  if (!people.length) return text;
  const byName = new Map(people.map((person) => [draftName(person.name), person]));
  // Longer names first, so "@Mara Lindqvist" is not read as "@Mara".
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map(escaped);
  return text.replace(new RegExp(`@(${names.join("|")})(?![\\p{L}\\p{N}])`, "gu"), (all, name: string) => {
    const person = byName.get(name);
    return person ? personToken(person) : all;
  });
}

/** The `@word` the cursor stands in, while it is being typed. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const match = /(?:^|[\s([{"'„“/-])@([^\s@[\]()]{0,40})$/.exec(text.slice(0, caret));
  if (!match) return null;
  const query = match[1] ?? "";
  return { start: caret - query.length - 1, query };
}
