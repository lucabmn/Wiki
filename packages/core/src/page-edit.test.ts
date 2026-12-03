import type { TiptapNode } from "@octavo/db/schema";
import { describe, expect, it } from "vite-plus/test";
import { applyContentEdit } from "./page-edit.ts";

const heading = (level: number, text: string): TiptapNode => ({
  type: "heading",
  attrs: { level },
  content: [{ type: "text", text }],
});
const para = (text: string): TiptapNode => ({ type: "paragraph", content: [{ type: "text", text }] });
/** A block Markdown cannot express; it must survive edits elsewhere untouched. */
const image: TiptapNode = { type: "image", attrs: { src: "/api/files/f1", width: 320, align: "center" } };

const doc: TiptapNode = {
  type: "doc",
  content: [
    para("Intro"),
    heading(2, "Setup"),
    para("Install it."),
    heading(3, "macOS"),
    para("Use brew."),
    heading(3, "Troubleshooting"),
    para("Restart."),
    heading(2, "Rollback"),
    image,
    para("Revert the tag."),
    heading(2, "macOS"),
    para("Second macOS section."),
    { type: "paragraph" },
  ],
};

const texts = (node: TiptapNode) =>
  (node.content ?? []).map((n) => (n.type === "image" ? "[image]" : (n.content?.[0]?.text ?? "")));

describe("applyContentEdit", () => {
  it("appends without leaving empty paragraphs in between, and prepends", () => {
    expect(texts(applyContentEdit(doc, { mode: "append", markdown: "End." })).slice(-2)).toEqual([
      "Second macOS section.",
      "End.",
    ]);
    expect(texts(applyContentEdit(doc, { mode: "prepend", markdown: "Top." })).slice(0, 2)).toEqual([
      "Top.",
      "Intro",
    ]);
  });

  it("replaces one section and keeps every other block as the identical node", () => {
    const result = applyContentEdit(doc, {
      mode: "replace_section",
      section: "Setup",
      markdown: "New setup.",
    });
    expect(texts(result)).toEqual([
      "Intro",
      "Setup",
      "New setup.",
      "Rollback",
      "[image]",
      "Revert the tag.",
      "macOS",
      "Second macOS section.",
      "",
    ]);
    expect(result.content?.[4]).toBe(image);
  });

  it("replaces the heading too when the new Markdown starts with a heading of the same level", () => {
    const result = applyContentEdit(doc, {
      mode: "replace_section",
      section: "## Rollback",
      markdown: "## Rolling back\n\nUse the button.",
    });
    expect(texts(result)).toContain("Rolling back");
    expect(texts(result)).not.toContain("Rollback");
    expect(texts(result)).not.toContain("[image]");
  });

  it("inserts below a heading and appends to the end of a section, subsections included", () => {
    expect(
      texts(
        applyContentEdit(doc, { mode: "insert_after_heading", section: "rollback", markdown: "Note." }),
      ).slice(7, 10),
    ).toEqual(["Rollback", "Note.", "[image]"]);
    const appended = texts(
      applyContentEdit(doc, { mode: "append_to_section", section: "Setup", markdown: "More." }),
    );
    expect(appended.slice(5, 9)).toEqual(["Troubleshooting", "Restart.", "More.", "Rollback"]);
  });

  it("asks for a path when a heading repeats, and lists the headings when none matches", () => {
    expect(() => applyContentEdit(doc, { mode: "replace_section", section: "macOS", markdown: "x" })).toThrow(
      /matches 2 headings[\s\S]*Setup > macOS/,
    );
    const byPath = applyContentEdit(doc, {
      mode: "replace_section",
      section: "Setup > macOS",
      markdown: "Port.",
    });
    expect(texts(byPath).slice(3, 6)).toEqual(["macOS", "Port.", "Troubleshooting"]);
    expect(() =>
      applyContentEdit(doc, { mode: "append_to_section", section: "Deploy", markdown: "x" }),
    ).toThrow(/No heading "Deploy"[\s\S]*## Rollback/);
  });
});
