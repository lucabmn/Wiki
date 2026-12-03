/** How many leading groups fit, given each group's width and the room left for the "More" button. */
export function fittingGroups(widths: number[], available: number, moreWidth: number, gap: number): number {
  const total = widths.reduce((sum, w, i) => sum + w + (i ? gap : 0), 0);
  if (total <= available) return widths.length;
  let used = moreWidth;
  for (let i = 0; i < widths.length; i++) {
    used += (widths[i] ?? 0) + gap;
    if (used > available) return i;
  }
  return widths.length;
}
