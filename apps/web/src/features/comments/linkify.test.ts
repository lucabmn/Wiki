import { describe, expect, it } from "vite-plus/test";
import { linkify } from "./linkify.ts";

describe("linkify", () => {
  it("keeps plain text as one segment", () => {
    expect(linkify("No links here.")).toEqual([{ kind: "text", text: "No links here." }]);
  });

  it("finds http, https and www links and leaves trailing punctuation out", () => {
    expect(linkify("See https://example.com/a?b=1, or www.octavo.dev.")).toEqual([
      { kind: "text", text: "See " },
      { kind: "link", text: "https://example.com/a?b=1", href: "https://example.com/a?b=1" },
      { kind: "text", text: ", or " },
      { kind: "link", text: "www.octavo.dev", href: "https://www.octavo.dev" },
      { kind: "text", text: "." },
    ]);
  });

  it("finds the people a comment names", () => {
    expect(linkify("[@Mara Lindqvist](/people/u1): see https://example.com")).toEqual([
      { kind: "person", text: "@Mara Lindqvist", id: "u1" },
      { kind: "text", text: ": see " },
      { kind: "link", text: "https://example.com", href: "https://example.com" },
    ]);
  });

  it("balances parentheses", () => {
    expect(linkify("(docs: https://en.wikipedia.org/wiki/Octavo_(book))")).toEqual([
      { kind: "text", text: "(docs: " },
      {
        kind: "link",
        text: "https://en.wikipedia.org/wiki/Octavo_(book)",
        href: "https://en.wikipedia.org/wiki/Octavo_(book)",
      },
      { kind: "text", text: ")" },
    ]);
  });

  it("never links other schemes and never treats markup as anything but text", () => {
    const segments = linkify('javascript:alert(1) <img src=x onerror="x"> data:text/html,hi');
    expect(segments).toEqual([
      { kind: "text", text: 'javascript:alert(1) <img src=x onerror="x"> data:text/html,hi' },
    ]);
  });
});
