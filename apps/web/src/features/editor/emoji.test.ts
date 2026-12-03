import { describe, expect, it } from "vite-plus/test";
import { EMOJI, findEmoji } from "./emoji.ts";

describe("findEmoji", () => {
  it("lists everything for an empty query", () => {
    expect(findEmoji(" ")).toHaveLength(EMOJI.length);
  });

  it("matches the start of any keyword", () => {
    expect(findEmoji("rock")).toEqual(["🚀"]);
    expect(findEmoji("Calend")).toEqual(["📅", "🗓️"]);
  });

  it("offers a pasted emoji as itself", () => {
    expect(findEmoji("🦄")).toEqual(["🦄"]);
  });
});
