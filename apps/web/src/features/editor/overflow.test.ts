import { describe, expect, it } from "vite-plus/test";
import { fittingGroups } from "./overflow.ts";

describe("fittingGroups", () => {
  it("keeps every group when they all fit, without room for More", () => {
    expect(fittingGroups([100, 100, 100], 316, 40, 8)).toBe(3);
  });

  it("moves trailing groups out and leaves room for More", () => {
    // 40 (More) + 108 + 108 = 256 fits in 300; a third group would not.
    expect(fittingGroups([100, 100, 100], 300, 40, 8)).toBe(2);
  });

  it("can move everything into More", () => {
    expect(fittingGroups([100, 100], 60, 40, 8)).toBe(0);
  });
});
