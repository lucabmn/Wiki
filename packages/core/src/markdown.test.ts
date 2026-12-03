import { describe, expect, it } from "vite-plus/test";
import { excerptOf, markdownToTiptap, outlineOf, tiptapToMarkdown, type TiptapNode } from "./markdown.ts";

const roundTrip = (md: string) => tiptapToMarkdown(markdownToTiptap(md));

describe("markdown round-trip", () => {
  it.each([
    ["headings and paragraphs", "# Title\n\nSome text.\n\n## Section\n\nMore text.\n"],
    [
      "marks",
      "Text with **bold**, _italic_, ~~strike~~, `code`, ==marked== and a [link](https://example.com).\n",
    ],
    ["nested marks", "A **bold _and italic_ phrase** here.\n"],
    ["bullet list", "- One\n- Two\n  - Nested\n- Three\n"],
    ["ordered list", "3. Three\n4. Four\n"],
    ["task list", "- [ ] Open\n- [x] Done\n"],
    ["blockquote", "> Quoted text\n>\n> Second paragraph\n"],
    ["callouts", "> [!WARNING]\n> Rotate the key first.\n\n> [!TIP]\n> Use the shortcut.\n"],
    ["code block", "```ts\nconst a = 1;\n```\n"],
    ["horizontal rule", "Above\n\n---\n\nBelow\n"],
    ["table", "| Name | Role |\n| --- | --- |\n| Mara | Owner |\n| Theo | Viewer |\n"],
    ["image", '![Network diagram](/api/files/abc123 "VPN")\n'],
    ["hard break", "Line one\\\nline two\n"],
    ["escaped characters", "Use 2 \\* 3 and \\_underscores\\_ and \\[brackets\\].\n"],
    ["underscores inside words", "Open Q3_report.pdf or snake_case_name.\n"],
  ])("%s", (_name, md) => {
    expect(roundTrip(md)).toBe(md);
  });

  it("maps GitHub alerts to callout kinds and back", () => {
    const doc = markdownToTiptap("> [!CAUTION]\n> Do not do this.\n\n> [!IMPORTANT]\n> Read this.\n");
    expect(doc.content?.map((n) => [n.type, n.attrs?.kind])).toEqual([
      ["callout", "danger"],
      ["callout", "info"],
    ]);
    expect(tiptapToMarkdown(doc)).toBe("> [!CAUTION]\n> Do not do this.\n\n> [!NOTE]\n> Read this.\n");
  });

  it("keeps an image's display width as a URL fragment", () => {
    const md = '![Cell layout](/api/files/f_9#size=60 "Greenhouse cell")\n';
    const [image] = markdownToTiptap(md).content ?? [];
    expect(image?.attrs).toMatchObject({ fileId: "f_9", src: "/api/files/f_9", size: 60 });
    expect(roundTrip(md)).toBe(md);
    // Out-of-range or full width sizes are dropped rather than stored.
    expect(markdownToTiptap("![x](/api/files/f_9#size=100)").content?.[0]?.attrs?.size).toBeNull();
  });

  it("keeps the file id of uploaded images", () => {
    const [image] = markdownToTiptap("![Diagram](/api/files/f_123)").content ?? [];
    expect(image).toMatchObject({ type: "image", attrs: { fileId: "f_123", alt: "Diagram" } });
  });

  it("serialises a JSON-first document without losing structure", () => {
    const doc: TiptapNode = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Steps" }] },
        {
          type: "taskList",
          content: [
            {
              type: "taskItem",
              attrs: { checked: true },
              content: [{ type: "paragraph", content: [{ type: "text", text: "Laptop" }] }],
            },
            {
              type: "taskItem",
              attrs: { checked: false },
              content: [
                {
                  type: "paragraph",
                  content: [
                    { type: "text", text: "VPN ", marks: [{ type: "bold" }] },
                    { type: "text", text: "access" },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: "callout",
          attrs: { kind: "info" },
          content: [{ type: "paragraph", content: [{ type: "text", text: "Ask IT." }] }],
        },
      ],
    };
    const md = tiptapToMarkdown(doc);
    expect(md).toBe("## Steps\n\n- [x] Laptop\n- [ ] **VPN** access\n\n> [!NOTE]\n> Ask IT.\n");
    expect(markdownToTiptap(md)).toEqual({
      type: "doc",
      content: [
        doc.content?.[0],
        {
          type: "taskList",
          content: [
            doc.content?.[1]?.content?.[0],
            {
              type: "taskItem",
              attrs: { checked: false },
              content: [
                {
                  type: "paragraph",
                  content: [
                    { type: "text", text: "VPN", marks: [{ type: "bold" }] },
                    { type: "text", text: " access" },
                  ],
                },
              ],
            },
          ],
        },
        doc.content?.[2],
      ],
    });
  });

  it("clamps headings deeper than level 3", () => {
    expect(markdownToTiptap("#### Deep").content?.[0]?.attrs).toEqual({ level: 3 });
  });
});

describe("derived text", () => {
  const doc = markdownToTiptap(
    "# Title\n\nFirst paragraph of the page.\n\n## Setup\n\nSecond.\n\n## Setup\n",
  );
  it("builds an excerpt from body text", () => {
    expect(excerptOf(doc)).toBe("First paragraph of the page. Second.");
  });
  it("builds a unique outline", () => {
    expect(outlineOf(doc).map((o) => o.id)).toEqual(["title", "setup", "setup-2"]);
  });
});

describe("soft line breaks", () => {
  it("joins wrapped source lines with a space", () => {
    const doc = markdownToTiptap(
      "1. **Check the light.** Red means\n   the controller stopped it.\n\nA wrapped\nparagraph.",
    );
    const texts = JSON.stringify(doc);
    expect(texts).not.toContain("\n");
    expect(texts).toContain("Red means the controller stopped it.");
    expect(texts).toContain("A wrapped paragraph.");
  });
});

describe("formatting Markdown cannot express", () => {
  it.each([
    ["underline", "Read the <u>whole</u> page.\n"],
    ["text colour", 'A <span data-color="red">red</span> word.\n'],
    ["coloured highlight", 'A <mark data-color="green">green</mark> and ==yellow== marker.\n'],
    ["nested", "**Bold <u>and underlined</u>** text.\n"],
    ["aligned paragraph", '<div align="center">\n\nCentred **text**\n\n</div>\n'],
    ["aligned heading", '<div align="right">\n\n## Right\n\n</div>\n'],
    [
      "collapsible section",
      "<details>\n<summary>Details &amp; more</summary>\n\nHidden **text**\n\n- One\n\n</details>\n",
    ],
    [
      "nested sections",
      "<details>\n<summary>Outer</summary>\n\n<details>\n<summary>Inner</summary>\n\nDeep\n\n</details>\n\n</details>\n",
    ],
    ["attachment", '[Q3_report.pdf](/api/files/f_1 "PDF, 1.2 MB")\n'],
    ["aligned image", '![Plan](/api/files/f_2#size=40&align=right "Floor")\n'],
    ["image aligned only", "![Plan](/api/files/f_2#align=left)\n"],
  ])("%s round-trips", (_name, md) => {
    expect(roundTrip(md)).toBe(md);
  });

  it("parses inline HTML into marks", () => {
    const [p] = markdownToTiptap('Some <u>under</u> and <span data-color="blue">blue</span>.').content ?? [];
    expect(p?.content).toEqual([
      { type: "text", text: "Some " },
      { type: "text", text: "under", marks: [{ type: "underline" }] },
      { type: "text", text: " and " },
      { type: "text", text: "blue", marks: [{ type: "textColor", attrs: { color: "blue" } }] },
      { type: "text", text: "." },
    ]);
  });

  it("drops unknown colours but keeps the text", () => {
    const [p] = markdownToTiptap('<span data-color="hotpink">pink</span>').content ?? [];
    expect(p?.content).toEqual([{ type: "text", text: "pink" }]);
    const doc: TiptapNode = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "x", marks: [{ type: "textColor", attrs: { color: "#f00" } }] }],
        },
      ],
    };
    expect(tiptapToMarkdown(doc)).toBe("x\n");
  });

  it("treats a default highlight with a null colour like ==marker==", () => {
    const doc: TiptapNode = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "hit", marks: [{ type: "highlight", attrs: { color: null } }] }],
        },
      ],
    };
    expect(tiptapToMarkdown(doc)).toBe("==hit==\n");
  });

  it("builds nodes for sections, alignment and attachments", () => {
    const doc = markdownToTiptap(
      '<div align="center">\n\n# Title\n\n</div>\n\n<details>\n<summary>More</summary>\n\nBody\n\n</details>\n\n[Plan.xlsx](/api/files/f_3 "XLSX, 840 KB")\n',
    );
    expect(doc.content).toEqual([
      {
        type: "heading",
        attrs: { level: 1, textAlign: "center" },
        content: [{ type: "text", text: "Title" }],
      },
      {
        type: "details",
        content: [
          { type: "detailsSummary", content: [{ type: "text", text: "More" }] },
          {
            type: "detailsContent",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Body" }] }],
          },
        ],
      },
      { type: "attachment", attrs: { fileId: "f_3", name: "Plan.xlsx", size: 860160 } },
    ]);
  });

  it("keeps a file link inside a sentence as a link", () => {
    const [p] = markdownToTiptap("See [the plan](/api/files/f_3) first.").content ?? [];
    expect(p?.type).toBe("paragraph");
  });

  it("leaves left alignment and unknown HTML alone", () => {
    const doc: TiptapNode = {
      type: "doc",
      content: [{ type: "paragraph", attrs: { textAlign: "left" }, content: [{ type: "text", text: "a" }] }],
    };
    expect(tiptapToMarkdown(doc)).toBe("a\n");
    expect(markdownToTiptap('<div class="x">\n\nHi\n\n</div>').content?.[0]?.content?.[0]?.text).toBe(
      '<div class="x">',
    );
  });

  it("serialises an attachment without a size", () => {
    const doc: TiptapNode = {
      type: "doc",
      content: [{ type: "attachment", attrs: { fileId: "f_9", name: "notes.txt", size: null } }],
    };
    expect(tiptapToMarkdown(doc)).toBe('[notes.txt](/api/files/f_9 "TXT")\n');
  });
});
