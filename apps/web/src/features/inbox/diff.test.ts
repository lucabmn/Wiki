import { m } from "@octavo/i18n/messages";
import { describe, expect, it } from "vite-plus/test";
import {
  diffMarkdown,
  diffSequence,
  diffStats,
  diffWords,
  inlineText,
  toBlocks,
  withContext,
} from "./diff.ts";

describe("inlineText", () => {
  it("drops Markdown syntax but keeps the words", () => {
    expect(inlineText("**Bold**, *italic*, `code` and [a link](/pages/abc)")).toBe(
      "Bold, italic, code and a link",
    );
    expect(inlineText('==marked== <span data-color="red">red</span> \\*not italic\\*')).toBe(
      "marked red *not italic*",
    );
    expect(inlineText("snake_case_name stays")).toBe("snake_case_name stays");
    expect(inlineText("![Robot](/files/x.png)")).toBe("[Robot]");
  });
});

describe("toBlocks", () => {
  it("splits headings, paragraphs, list items, tasks, tables, quotes and code", () => {
    const blocks = toBlocks(`# Title

First line
continues here.

- one
  more of one
- two
  - nested
1. first
- [x] done

| A | B |
| --- | --- |
| 1 | **2** |

> [!TIP]
> Be kind.

\`\`\`ts
const a = 1;
\`\`\`

---`);
    expect(blocks.map((b) => b.kind)).toEqual([
      "heading",
      "paragraph",
      "item",
      "item",
      "item",
      "item",
      "task",
      "row",
      "row",
      "quote",
      "code",
      "rule",
    ]);
    expect(blocks[1]?.text).toBe("First line\ncontinues here.");
    expect(blocks[2]?.text).toBe("one\nmore of one");
    expect(blocks[4]?.level).toBe(1);
    expect(blocks[5]?.marker).toBe("1.");
    expect(blocks[6]?.marker).toBe("done");
    expect(blocks[8]?.text).toBe("1  ·  2");
    // The name of the callout follows the current locale: "Tip: Be kind." in English.
    expect(blocks[9]?.text).toBe(m.inbox_diff_callout({ kind: "tip", text: "Be kind." }));
    expect(blocks[10]?.text).toBe("const a = 1;");
  });
});

describe("diffSequence", () => {
  it("finds the longest common subsequence", () => {
    const ops = diffSequence("abcxd".split(""), "abyd".split(""), (a, b) => a === b);
    expect(ops.map((o) => `${o.type[0]}${o.item}`).join(" ")).toBe("sa sb dc dx ay sd");
  });

  it("handles empty sides", () => {
    expect(diffSequence([], ["a"], (a, b) => a === b)).toEqual([{ type: "add", item: "a" }]);
    expect(diffSequence(["a"], [], (a, b) => a === b)).toEqual([{ type: "del", item: "a" }]);
  });
});

describe("diffWords", () => {
  it("marks replaced words, deletions first", () => {
    expect(diffWords("Enter them in the HR system.", "Enter them in Personio.")).toEqual([
      { type: "same", text: "Enter them in " },
      { type: "del", text: "the HR system" },
      { type: "add", text: "Personio" },
      { type: "same", text: "." },
    ]);
  });

  it("reconstructs both texts", () => {
    const before = "Acknowledge within 15 minutes, even if you only say that you are looking.";
    const after = "Acknowledge within 10 minutes, even if you only say you are looking into it.";
    const parts = diffWords(before, after);
    const side = (keep: "del" | "add") =>
      parts
        .filter((p) => p.type === "same" || p.type === keep)
        .map((p) => p.text)
        .join("");
    expect(side("del")).toBe(before);
    expect(side("add")).toBe(after);
  });
});

describe("diffMarkdown", () => {
  const before = `## Booking time off

1. Agree the dates with your manager.
2. Enter them in the HR system so payroll updates.
3. Arrange a swap first.

## Sick leave

Tell your manager early.`;
  const after = `## Booking time off

1. Agree the dates with your manager.
2. Enter them in Personio so payroll updates.
3. Arrange a swap first.
4. Note it in the on-call calendar.

## Sick leave

Tell your manager early.`;

  it("pairs similar blocks as word changes and keeps new blocks as additions", () => {
    const rows = diffMarkdown(before, after);
    expect(rows.map((r) => r.type)).toEqual(["same", "same", "change", "same", "add", "same", "same"]);
    const change = rows[2];
    if (change?.type !== "change") throw new Error("expected a change");
    expect(change.words.filter((w) => w.type !== "same").map((w) => w.text)).toEqual([
      "the HR system",
      "Personio",
    ]);
    expect(diffStats(rows)).toEqual({ added: 1, removed: 0, changed: 1 });
  });

  it("treats unrelated replacements as removed and added", () => {
    const rows = diffMarkdown("Old intro about robots.", "Completely different words here.");
    expect(rows.map((r) => r.type)).toEqual(["del", "add"]);
  });

  it("reports nothing for equal texts and folds unchanged runs around changes", () => {
    expect(diffMarkdown(before, before).every((r) => r.type === "same")).toBe(true);
    const long = Array.from({ length: 10 }, (_, i) => `Paragraph ${i}.`).join("\n\n");
    const rows = diffMarkdown(long, long.replace("Paragraph 5.", "Paragraph five."));
    const segments = withContext(rows, 1);
    expect(segments.map((s) => `${s.type}:${s.rows.length}`)).toEqual([
      "collapsed:4",
      "rows:3",
      "collapsed:3",
    ]);
  });
});
