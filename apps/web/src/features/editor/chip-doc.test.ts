import { tasksOf } from "@octavo/core/chips";
import { markdownToTiptap, tiptapToMarkdown } from "@octavo/core/markdown";
import { describe, expect, it } from "vite-plus/test";
import { chipsToLinks, linksToChips } from "./chip-doc.ts";

const chipsIn = (value: unknown): number => (JSON.stringify(value).match(/"type":"chip"/g) ?? []).length;

describe("chips and links", () => {
  const markdown = [
    "Ask [@Mara Lindqvist](/people/u1) or read [the guide](/pages/p1).",
    "",
    "- [ ] Book the room [@Jonas Weber](/people/u2) [15 Jan 2027](/date/2027-01-15)",
    "- [x] Send the **list** [@Mara Lindqvist](/people/u1)",
  ].join("\n");

  it("survive the way into the editor and back", () => {
    const doc = markdownToTiptap(markdown);
    const inEditor = linksToChips(doc);
    expect(chipsIn(inEditor)).toBe(4);
    expect(JSON.stringify(inEditor)).toContain("/pages/p1");
    const back = chipsToLinks(inEditor);
    expect(chipsIn(back)).toBe(0);
    expect(tiptapToMarkdown(back)).toBe(tiptapToMarkdown(doc));
    expect(tasksOf(back)).toEqual(tasksOf(doc));
  });

  it("make one chip of a link with mixed formatting and keep days that do not exist as links", () => {
    const link = (href: string) => ({ type: "link", attrs: { href } });
    const paragraph = {
      type: "paragraph",
      content: [
        { type: "text", text: "@Mara ", marks: [link("/people/u1")] },
        { type: "text", text: "Lindqvist", marks: [link("/people/u1"), { type: "bold" }] },
        { type: "text", text: "31 Feb", marks: [link("/date/2027-02-31")] },
      ],
    };
    expect(linksToChips(paragraph).content).toEqual([
      { type: "chip", attrs: { href: "/people/u1", label: "@Mara Lindqvist" } },
      paragraph.content[2],
    ]);
  });

  it("leave nodes alone that hold only text", () => {
    const summary = {
      type: "detailsSummary",
      content: [{ type: "text", text: "@Mara", marks: [{ type: "link", attrs: { href: "/people/u1" } }] }],
    };
    expect(linksToChips(summary)).toBe(summary);
  });

  it("keep other formatting of a chip, but never a second link", () => {
    const chip = {
      type: "chip",
      attrs: { href: "/people/u1", label: "@Mara" },
      marks: [{ type: "link", attrs: { href: "https://example.com" } }, { type: "bold" }],
    };
    expect(chipsToLinks(chip).marks).toEqual([
      { type: "link", attrs: { href: "/people/u1" } },
      { type: "bold" },
    ]);
  });
});
