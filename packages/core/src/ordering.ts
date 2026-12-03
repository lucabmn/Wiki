import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";

/** Fractional position keys: moving a page rewrites one row, never its siblings. */
export function positionBetween(before: string | null, after: string | null): string {
  return generateKeyBetween(before, after);
}

export function positionsAfter(last: string | null, count: number): string[] {
  return generateNKeysBetween(last, null, count);
}

/** Byte-wise comparison: fractional keys sort by code point, not by locale collation. */
export function comparePositions(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
