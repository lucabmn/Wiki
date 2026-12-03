/** Reciprocal Rank Fusion constant (Cormack et al.); larger values flatten the head of each list. */
export const RRF_K = 60;

/**
 * 1-based ranks for scores sorted best first; equal scores share a rank ("1224" ranking),
 * so an arbitrary tie-break never decides which item gets the bigger vote.
 */
export function competitionRanks(scores: readonly number[]): number[] {
  const ranks: number[] = [];
  scores.forEach((score, i) => {
    const prev = scores[i - 1];
    ranks.push(i > 0 && prev === score ? (ranks[i - 1] as number) : i + 1);
  });
  return ranks;
}

export type RankedList = {
  ids: readonly string[];
  /** Scores aligned with `ids` (best first); when given, ties share a rank. */
  scores?: readonly number[];
  weight?: number;
  /** Per-item multipliers of the vote, aligned with `ids` (how good this list thinks each match is). */
  votes?: readonly number[];
};

/**
 * Reciprocal Rank Fusion: every list votes weight / (k + rank) for each id it contains (rank starts at 1).
 * Returns ids with their fused score, best first; equal scores keep first-seen order.
 */
export function reciprocalRankFusion(
  lists: readonly RankedList[],
  k = RRF_K,
): Array<{ id: string; score: number }> {
  const scores = new Map<string, number>();
  for (const { ids, scores: listScores, weight = 1, votes } of lists) {
    const ranks = listScores ? competitionRanks(listScores) : ids.map((_, i) => i + 1);
    const seen = new Set<string>();
    ids.forEach((id, index) => {
      if (seen.has(id)) return;
      seen.add(id);
      const vote = weight * (votes?.[index] ?? 1);
      scores.set(id, (scores.get(id) ?? 0) + vote / (k + (ranks[index] ?? index + 1)));
    });
  }
  return [...scores].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score);
}
