import { describe, expect, it } from "vite-plus/test";
import { comparePositions, positionBetween, positionsAfter } from "./ordering.ts";

describe("fractional positions", () => {
  it("always produces a key strictly between its neighbours", () => {
    let low: string | null = null;
    let high: string | null = positionBetween(null, null);
    for (let i = 0; i < 200; i++) {
      const mid = positionBetween(low, high);
      if (low) expect(comparePositions(low, mid)).toBe(-1);
      if (high) expect(comparePositions(mid, high)).toBe(-1);
      // Alternate inserting at the front and in the middle to stress key growth.
      if (i % 2) low = mid;
      else high = mid;
    }
  });

  it("appends keys in ascending order", () => {
    const keys = positionsAfter(null, 50);
    expect([...keys].sort(comparePositions)).toEqual(keys);
  });
});
