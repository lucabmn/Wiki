import { describe, expect, it } from "vite-plus/test";
import { competitionRanks, RRF_K, reciprocalRankFusion } from "./fusion.ts";
import { detectLanguage } from "./language.ts";
import { mergeVariants, STRENGTH, strengthOf } from "./query.ts";
import {
  atLeastTsQuery,
  highlightRanges,
  identifierTokens,
  prefixTsQuery,
  queryTerms,
  stem,
} from "./terms.ts";
import type { HitEvidence, HitStrength } from "./types.ts";

describe("reciprocalRankFusion", () => {
  it("rewards items found by several lists over a single first place", () => {
    const fused = reciprocalRankFusion([{ ids: ["a", "b", "c"] }, { ids: ["c", "b", "d"] }]);
    // c (3rd + 1st) edges out b (2nd + 2nd); both beat a, which only one list found.
    expect(fused.map((f) => f.id)).toEqual(["c", "b", "a", "d"]);
    expect(fused[0]?.score).toBeCloseTo(1 / (RRF_K + 3) + 1 / (RRF_K + 1));
    expect(fused[1]?.score).toBeCloseTo(2 / (RRF_K + 2));
    expect(fused.at(-1)?.score).toBeCloseTo(1 / (RRF_K + 3));
  });

  it("applies weights, ignores duplicates within a list, and shares ranks on ties", () => {
    const fused = reciprocalRankFusion([
      { ids: ["a", "a", "b"], weight: 2 },
      { ids: ["x", "y", "z"], scores: [3, 3, 1] },
    ]);
    const score = Object.fromEntries(fused.map((f) => [f.id, f.score]));
    expect(score.a).toBeCloseTo(2 / (RRF_K + 1));
    expect(score.b).toBeCloseTo(2 / (RRF_K + 3));
    expect(score.x).toBeCloseTo(score.y as number);
    expect(score.z).toBeCloseTo(1 / (RRF_K + 3));
    expect(competitionRanks([5, 5, 4, 4, 1])).toEqual([1, 1, 3, 3, 5]);
    const voted = reciprocalRankFusion([{ ids: ["a", "b"], votes: [0.25, 1] }]);
    expect(voted.map((f) => f.id)).toEqual(["b", "a"]);
    expect(voted[1]?.score).toBeCloseTo(0.25 / (RRF_K + 1));
    expect(reciprocalRankFusion([])).toEqual([]);
  });
});

describe("query terms and highlights", () => {
  it("drops English and German stopwords but never everything", () => {
    expect(queryTerms("How do I reset my VPN password?")).toEqual(["reset", "vpn", "password"]);
    expect(queryTerms("Wie beantrage ich Urlaub?")).toEqual(["beantrag", "urlaub"]);
    expect(queryTerms("how to")).toEqual(["how", "to"]);
    expect(queryTerms("")).toEqual([]);
  });

  it("stems lightly so a prefix finds the other forms of a word", () => {
    expect(
      [
        "stops",
        "robots",
        "Entwickler",
        "holidays",
        "notes",
        "moving",
        "vpn",
        "2026s",
        "stopped",
        "stalled",
      ].map((w) => stem(w.toLowerCase())),
    ).toEqual(["stop", "robot", "entwickl", "holiday", "note", "moving", "vpn", "2026s", "stop", "stall"]);
    const text = "The robot stopped twice.";
    expect(highlightRanges(text, queryTerms("robots stops")).map(([a, b]) => text.slice(a, b))).toEqual([
      "robot",
      "stopped",
    ]);
  });

  it("marks whole words that start with a term, ignoring case and accents", () => {
    const text = "Robots stop; the robot's e-stop resets. Über-Übersicht: ROBOTIC arms.";
    const ranges = highlightRanges(text, ["robot", "ubersicht"]);
    expect(ranges.map(([a, b]) => text.slice(a, b))).toEqual(["Robots", "robot", "Übersicht", "ROBOTIC"]);
    for (const [a, b] of ranges) expect(a).toBeLessThan(b);
  });

  it("requires terms under four characters to match a whole word", () => {
    const text = "Use the VPN, not the vpnx tool or IT desk; it works at Fernhill (HIL rig).";
    const ranges = highlightRanges(text, ["it", "vpn", "hil", "work"]);
    expect(ranges.map(([a, b]) => text.slice(a, b))).toEqual(["VPN", "IT", "it", "works", "HIL"]);
    expect(highlightRanges(text, [])).toEqual([]);
  });

  it("builds a safe tsquery with prefixes only for longer terms", () => {
    expect(prefixTsQuery(["vpn", "o'reilly", "a&b|c", "rotation"])).toBe(
      "vpn | oreilly:* | abc | rotation:*",
    );
    expect(prefixTsQuery(["!!"])).toBeNull();
  });

  it("finds identifiers: codes, commands, file names, addresses, acronyms", () => {
    expect(identifierTokens("What does error code M317 mean?")).toEqual(["M317"]);
    expect(identifierTokens("wg-quick up and rust-toolchain.toml")).toEqual([
      "wg-quick",
      "rust-toolchain.toml",
    ]);
    expect(identifierTokens("mail privacy@fernhill.example about fern/+/debug/frames")).toEqual([
      "privacy@fernhill.example",
      "fern/+/debug/frames",
    ]);
    expect(identifierTokens("Was bedeutet KTLO?")).toEqual(["KTLO"]);
    expect(identifierTokens("How do I reset my password?")).toEqual([]);
    expect(identifierTokens("SAML für das Grower-Dashboard per E-Mail")).toEqual(["SAML"]);
  });

  it("builds an index-friendly 'at least k terms' query, smaller k when it would grow too large", () => {
    expect(atLeastTsQuery(["vpn", "macos", "setup"], 2)).toBe(
      "(vpn & macos:*) | (vpn & setup:*) | (macos:* & setup:*)",
    );
    expect(atLeastTsQuery(["vpn"], 2)).toBe("vpn");
    expect(atLeastTsQuery(["(", ")"], 2)).toBeNull();
    const twelve = Array.from({ length: 12 }, (_, i) => `term${String.fromCharCode(97 + i)}`);
    // Three of twelve would be 220 groups; two of twelve are 66.
    expect(atLeastTsQuery(twelve, 3)?.split(" | ")).toHaveLength(66);
    const twenty = Array.from({ length: 20 }, (_, i) => `term${String.fromCharCode(97 + i)}`);
    expect(atLeastTsQuery(twenty, 3)).toBe(prefixTsQuery(twenty));
  });
});

describe("language detection", () => {
  it("tells German from English by function words, and gives up on keywords", () => {
    expect(detectLanguage("Roboter bleibt stehen, was tun?")).toBe("de");
    expect(detectLanguage("Wie viele Urlaubstage habe ich?")).toBe("de");
    expect(detectLanguage("What do I do when a robot stops moving?")).toBe("en");
    expect(detectLanguage("E122")).toBeNull();
    expect(detectLanguage("MQTT broker")).toBeNull();
  });
});

describe("hit strength", () => {
  const none: HitEvidence = {
    similarity: null,
    coverage: 0,
    identifier: false,
    title: 0,
    titleSimilarity: null,
    chance: null,
    rerank: null,
  };

  it("is strong on exact evidence, whatever the vectors say", () => {
    expect(strengthOf({ ...none, identifier: true }, true)).toBe("strong");
    expect(strengthOf({ ...none, title: 1 }, true)).toBe("strong");
    expect(strengthOf({ ...none, coverage: 0.8 }, false)).toBe("strong");
  });

  it("does not count words that often meet by chance as exact evidence", () => {
    // "robot" and "stop" share a passage on several pages of a robotics wiki; "vpn" and "macos" hardly ever.
    expect(strengthOf({ ...none, coverage: 1, chance: 3 }, false)).toBe("partial");
    expect(strengthOf({ ...none, coverage: 1, chance: 0.2 }, false)).toBe("strong");
  });

  it("uses similarity only for calibrated models", () => {
    const close = { ...none, similarity: STRENGTH.strongSimilarity + 0.01 };
    const distant = { ...none, similarity: STRENGTH.weakSimilarity - 0.01 };
    expect(strengthOf(close, true)).toBe("strong");
    expect(strengthOf(distant, true)).toBe("weak");
    expect(strengthOf(close, false)).toBe("partial");
    expect(strengthOf({ ...distant, coverage: 0.5 }, true)).toBe("partial");
  });

  it("lets a cross-encoder confirm or rule out, but not overrule exact evidence", () => {
    expect(strengthOf({ ...none, similarity: 0.84, rerank: STRENGTH.strongRerank }, true)).toBe("strong");
    expect(strengthOf({ ...none, similarity: 0.84, rerank: STRENGTH.weakRerank - 1 }, true)).toBe("weak");
    expect(strengthOf({ ...none, identifier: true, rerank: STRENGTH.weakRerank - 1 }, true)).toBe("strong");
  });
});

describe("mergeVariants", () => {
  const evidence: HitEvidence = {
    similarity: null,
    coverage: 0,
    identifier: false,
    title: 0,
    titleSimilarity: null,
    chance: null,
    rerank: null,
  };
  const list = (entries: Array<[string, HitStrength]>) => ({
    ranked: entries.map(([id]) => ({ id, score: 0, chunks: [], evidence })),
    strength: new Map(entries),
    lanes: new Map(),
    terms: [],
    reranked: false,
  });
  const merge = (...lists: Array<Array<[string, HitStrength]>>) =>
    mergeVariants(lists.map(list)).map((m) => [m.page.id, m.strength, m.variant]);

  it("keeps the order and strengths of a single phrasing", () => {
    expect(
      merge([
        ["a", "strong"],
        ["b", "weak"],
      ]),
    ).toEqual([
      ["a", "strong", 0],
      ["b", "weak", 0],
    ]);
  });

  it("lets an alternative raise a page one level above what the query found for it, and order it", () => {
    const merged = merge(
      [
        ["a", "partial"],
        ["b", "weak"],
        ["c", "weak"],
      ],
      [
        ["d", "strong"],
        ["b", "strong"],
        ["a", "strong"],
        ["c", "weak"],
      ],
      [
        ["c", "weak"],
        ["b", "weak"],
      ],
    );
    expect(merged).toEqual([
      // Partial for the query, confirmed by an alternative.
      ["a", "strong", 1],
      // Weak for the query: an alternative cannot make it clear on its own.
      ["b", "partial", 1],
      // Not found by the query at all, but clearly by an alternative: first among the weak ones.
      ["d", "weak", 1],
      ["c", "weak", 2],
    ]);
  });
});
