import { describe, expect, it } from "vite-plus/test";
import { linkedPageId, linkedPageIds } from "./links.ts";
import { findWikiLinks } from "./wikilinks.ts";

const ORIGIN = "https://wiki.example.test";

describe("linkedPageId", () => {
  it("accepts app-relative and same-origin page links only", () => {
    expect(linkedPageId("/pages/abc123", ORIGIN)).toBe("abc123");
    expect(linkedPageId("/pages/abc123#rollback", ORIGIN)).toBe("abc123");
    expect(linkedPageId(`${ORIGIN}/pages/abc123?x=1`, ORIGIN)).toBe("abc123");
    expect(linkedPageId("https://evil.example/pages/abc123", ORIGIN)).toBeNull();
    expect(linkedPageId("/spaces/eng", ORIGIN)).toBeNull();
    expect(linkedPageId(42, ORIGIN)).toBeNull();
  });

  it("collects distinct targets from link marks anywhere in a document", () => {
    const link = (href: string) => ({ type: "text", text: "x", marks: [{ type: "link", attrs: { href } }] });
    const doc = {
      type: "doc",
      content: [
        { type: "paragraph", content: [link("/pages/a"), link("https://example.org")] },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [link("/pages/b"), link("/pages/a")] }],
            },
          ],
        },
      ],
    };
    expect(linkedPageIds(doc, ORIGIN)).toEqual(["a", "b"]);
  });
});

describe("findWikiLinks", () => {
  it("finds [[Title]] and [[Title|label]] outside code, and ignores embeds", () => {
    const markdown = [
      "See [[Release process]] and [[ Rollback  plan |the rollback]].",
      "Not `[[inline code]]`, not ![[embed.png]].",
      "```",
      "[[in a fence]]",
      "```",
      "Last [[Onboarding]].",
    ].join("\n");
    expect(findWikiLinks(markdown)).toEqual([
      { raw: "[[Release process]]", title: "Release process", label: "Release process" },
      { raw: "[[ Rollback  plan |the rollback]]", title: "Rollback  plan", label: "the rollback" },
      { raw: "[[Onboarding]]", title: "Onboarding", label: "Onboarding" },
    ]);
  });
});
