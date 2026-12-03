export type Range = readonly [number, number];
export type Snippet = {
  text: string;
  highlights: Array<[number, number]>;
  clippedStart: boolean;
  clippedEnd: boolean;
};

/**
 * A window of about `max` characters from a passage, placed where the most highlights fall, cut at word
 * boundaries, with highlight ranges shifted into the window. Without highlights it shows the beginning.
 */
export function snippet(text: string, highlights: readonly Range[], max = 280): Snippet {
  // List and task markers ("- [x] ", "1. ") read as noise in one line: drop them, separating items with " · ".
  // Whitespace runs collapse to one space. `map` takes every old index to its index in `clean`.
  const markers = new Map<number, number>();
  for (const m of text.matchAll(/^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm))
    markers.set(m.index, m[0].length);
  let clean = "";
  const map: number[] = [];
  for (let i = 0; i < text.length;) {
    const skip = markers.get(i);
    if (skip) {
      const sep = clean.trimEnd().length ? " · " : "";
      clean = clean.trimEnd() + sep;
      for (let k = 0; k < skip; k++) map.push(clean.length);
      i += skip;
      continue;
    }
    const ch = text[i] ?? "";
    map.push(clean.length);
    if (/\s/.test(ch)) {
      if (clean.length && !clean.endsWith(" ")) clean += " ";
    } else clean += ch;
    i++;
  }
  map.push(clean.length);
  clean = clean.trimEnd();
  const ranges = highlights
    .map(([a, b]) => [map[a] ?? 0, map[b] ?? clean.length] as [number, number])
    .filter(([a, b]) => b > a);

  if (clean.length <= max) return { text: clean, highlights: ranges, clippedStart: false, clippedEnd: false };

  let start = 0;
  let best = -1;
  for (const [a] of ranges) {
    const from = Math.max(0, a - Math.round(max * 0.25));
    const count = ranges.filter(([x, y]) => x >= from && y <= from + max).length;
    if (count > best) {
      best = count;
      start = from;
    }
  }
  start = Math.min(start, Math.max(0, clean.length - max));
  let end = Math.min(clean.length, start + max);
  if (start > 0) {
    const space = clean.indexOf(" ", start);
    if (space !== -1 && space < start + 24) start = space + 1;
  }
  if (end < clean.length) {
    const space = clean.lastIndexOf(" ", end);
    if (space > end - 24) end = space;
  }
  return {
    text: clean.slice(start, end),
    highlights: ranges
      .filter(([a, b]) => a >= start && b <= end)
      .map(([a, b]) => [a - start, b - start] as [number, number]),
    clippedStart: start > 0,
    clippedEnd: end < clean.length,
  };
}
