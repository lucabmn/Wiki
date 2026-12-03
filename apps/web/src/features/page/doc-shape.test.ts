import { describe, expect, it } from "vite-plus/test";
import { docShape } from "./doc-shape.ts";

const link = (attrs: Record<string, unknown>) => ({
  type: "doc",
  content: [
    {
      type: "paragraph",
      attrs: { textAlign: null },
      content: [{ type: "text", text: "Docs", marks: [{ type: "link", attrs }] }],
    },
  ],
});

describe("docShape", () => {
  it("ignores what the editor adds on load", () => {
    const stored = link({ href: "/pages/abc" });
    const loaded = link({
      href: "/pages/abc",
      rel: "noopener noreferrer nofollow",
      target: null,
      class: null,
    });
    expect(docShape(loaded)).toBe(docShape(stored));
  });

  it("ignores trailing empty paragraphs but keeps an empty document", () => {
    const doc = link({ href: "/pages/abc" });
    const withTail = { ...doc, content: [...doc.content, { type: "paragraph" }, { type: "paragraph" }] };
    expect(docShape(withTail)).toBe(docShape(doc));
    expect(docShape({ type: "doc", content: [{ type: "paragraph" }] })).toBe(
      '{"type":"doc","content":[{"type":"paragraph"}]}',
    );
  });

  it("sees real changes", () => {
    expect(docShape(link({ href: "/pages/abc" }))).not.toBe(docShape(link({ href: "/pages/xyz" })));
    const aligned = link({ href: "/pages/abc" });
    aligned.content[0]!.attrs.textAlign = "center" as never;
    expect(docShape(aligned)).not.toBe(docShape(link({ href: "/pages/abc" })));
  });
});
