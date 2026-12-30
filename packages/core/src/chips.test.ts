import { describe, expect, it } from "vite-plus/test";
import { dayOfHref, mentionedPeople, personOfHref, tasksOf } from "./chips.ts";
import { markdownToTiptap, tiptapToMarkdown } from "./markdown.ts";

const MARKDOWN = `Thanks [@Ines](/people/u2)

- [ ] Send the offer [@Mara Lindqvist](/people/u1) [15 Jan 2027](/date/2027-01-15)
  - [x] Check prices
- [ ] Call back`;

describe("chips", () => {
  it("reads person and date links", () => {
    expect(personOfHref("/people/u1")).toBe("u1");
    expect(personOfHref("/pages/u1")).toBeNull();
    expect(dayOfHref("/date/2027-01-15")).toBe("2027-01-15");
    expect(dayOfHref("/date/2027-02-31")).toBeNull();
  });

  it("finds people and tasks in a document", () => {
    const doc = markdownToTiptap(MARKDOWN);
    expect(mentionedPeople(doc)).toEqual(["u2", "u1"]);
    expect(tasksOf(doc)).toEqual([
      { index: 0, text: "Send the offer", done: false, assigneeId: "u1", dueOn: "2027-01-15" },
      { index: 1, text: "Check prices", done: true, assigneeId: null, dueOn: null },
      { index: 2, text: "Call back", done: false, assigneeId: null, dueOn: null },
    ]);
  });

  it("survives a Markdown round trip", () => {
    const doc = markdownToTiptap(MARKDOWN);
    expect(tasksOf(markdownToTiptap(tiptapToMarkdown(doc)))).toEqual(tasksOf(doc));
  });
});
