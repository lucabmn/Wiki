import type { TiptapNode } from "@octavo/db/schema";

/*
 * People and dates inside a page are plain links with their own paths, so they survive Markdown, search and
 * every AI client: `[@Mara Lindqvist](/people/<user id>)` and `[15 Jan 2027](/date/2027-01-15)`.
 * Browser-safe: no database, no environment.
 */

const PERSON = /^\/people\/([A-Za-z0-9_-]{1,64})$/;
const DATE = /^\/date\/(\d{4}-\d{2}-\d{2})$/;

export const personHref = (userId: string) => `/people/${userId}`;
export const dateHref = (day: string) => `/date/${day}`;

export const personOfHref = (href: unknown): string | null =>
  typeof href === "string" ? (PERSON.exec(href.trim())?.[1] ?? null) : null;

/** The calendar day of a date link; null for days that do not exist. */
export function dayOfHref(href: unknown): string | null {
  const day = typeof href === "string" ? DATE.exec(href.trim())?.[1] : undefined;
  if (!day) return null;
  const parsed = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(day) ? day : null;
}

const hrefOf = (node: TiptapNode) => node.marks?.find((mark) => mark.type === "link")?.attrs?.href;

/** Distinct people named anywhere in a document, in order of appearance. */
export function mentionedPeople(doc: TiptapNode): string[] {
  const ids = new Set<string>();
  const visit = (node: TiptapNode) => {
    const id = personOfHref(hrefOf(node));
    if (id) ids.add(id);
    for (const child of node.content ?? []) visit(child);
  };
  visit(doc);
  return [...ids];
}

export type DocTask = {
  /** Position among all checklist items of the document. */
  index: number;
  /** The item's own text, without nested items, the person and the date. */
  text: string;
  done: boolean;
  assigneeId: string | null;
  dueOn: string | null;
};

/** Every checklist item in document order. The first person is the assignee, the first date the due day. */
export function tasksOf(doc: TiptapNode): DocTask[] {
  const tasks: DocTask[] = [];
  const visit = (node: TiptapNode) => {
    if (node.type === "taskItem") {
      const task: DocTask = {
        index: tasks.length,
        text: "",
        done: node.attrs?.checked === true,
        assigneeId: null,
        dueOn: null,
      };
      tasks.push(task);
      const read = (child: TiptapNode) => {
        // Nested lists are tasks or content of their own.
        if (/List$/.test(child.type)) return;
        if (child.text !== undefined) {
          const person = personOfHref(hrefOf(child));
          const day = dayOfHref(hrefOf(child));
          if (person) task.assigneeId ??= person;
          else if (day) task.dueOn ??= day;
          else task.text += child.text;
        }
        for (const inner of child.content ?? []) read(inner);
        if (child.type === "paragraph") task.text += " ";
      };
      for (const child of node.content ?? []) read(child);
      task.text = task.text.replace(/\s+/g, " ").trim();
    }
    for (const child of node.content ?? []) visit(child);
  };
  visit(doc);
  return tasks;
}
