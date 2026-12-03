import { describe, expect, it } from "vite-plus/test";
import { snippet } from "./snippet.ts";

const marked = (s: ReturnType<typeof snippet>) => s.highlights.map(([a, b]) => s.text.slice(a, b));

describe("snippet", () => {
  it("keeps short passages whole and collapses whitespace without losing highlights", () => {
    const text = "Check the\n\nstatus light first.";
    const s = snippet(text, [[text.indexOf("first"), text.indexOf("first") + 5]]);
    expect(s.text).toBe("Check the status light first.");
    expect(marked(s)).toEqual(["first"]);
    expect(s.clippedStart || s.clippedEnd).toBe(false);
  });

  it("moves the window to where the highlights are and cuts at word boundaries", () => {
    const filler = "lorem ipsum dolor sit amet ".repeat(20);
    const text = `${filler}the red status light means the safety controller stopped the robot. ${filler}`;
    const at = (word: string) => [text.indexOf(word), text.indexOf(word) + word.length] as const;
    const s = snippet(text, [at("red"), at("safety"), at("robot")], 120);
    expect(marked(s)).toEqual(["red", "safety", "robot"]);
    expect(s.clippedStart).toBe(true);
    expect(s.clippedEnd).toBe(true);
    expect(s.text.length).toBeLessThanOrEqual(120);
    expect(s.text.startsWith(" ")).toBe(false);
  });

  it("drops list and task markers and keeps highlights on the right words", () => {
    const text = "- [x] Collect your laptop\n\n- [ ] Sign in to your accounts\n\n1. Lunch with your buddy";
    const at = (word: string) => [text.indexOf(word), text.indexOf(word) + word.length] as const;
    const s = snippet(text, [at("laptop"), at("accounts"), at("Lunch")]);
    expect(s.text).toBe("Collect your laptop · Sign in to your accounts · Lunch with your buddy");
    expect(marked(s)).toEqual(["laptop", "accounts", "Lunch"]);
  });

  it("shows the beginning when nothing is highlighted", () => {
    const text = "First words come first. ".repeat(30);
    const s = snippet(text, [], 100);
    expect(s.text.startsWith("First words")).toBe(true);
    expect(s.clippedStart).toBe(false);
    expect(s.clippedEnd).toBe(true);
  });
});
