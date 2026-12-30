import type { SpaceColor } from "@octavo/db/schema";
import type { ReviewState } from "../review-state.ts";
import type { SearchArea } from "./scope.ts";

/** How a passage was found; drives the small indicator in the search UI. */
export type MatchKind = "semantic" | "keyword" | "both";

export type SearchPassage = {
  /** Heading trail of the chunk, e.g. "Escalation › Paging the on-call engineer". Empty before the first heading. */
  headingPath: string;
  /** Heading id on the page (same ids as `outlineOf`), for `/pages/<id>#<anchor>`. Null before the first heading. */
  anchor?: string | null;
  text: string;
  /** Character ranges in `text` that matched the query terms, as [start, end). */
  highlights: Array<[number, number]>;
  match: MatchKind;
};

export type SearchPageRef = {
  id: string;
  title: string;
  icon: string | null;
  spaceId: string;
  spaceName: string;
  spaceSlug: string;
  spaceColor: SpaceColor;
  spaceIcon: string;
  /** In the caller's private space (notes and memory), visible to nobody else. */
  isPrivate: boolean;
  /** An AI memory entry. */
  isMemory: boolean;
  /** Drafts only show up for people who can edit the space. */
  status: "draft" | "published";
  /** Whether someone checked the page, and whether that still holds; null: never checked. Not on suggestions. */
  review?: ReviewState | null;
  /** Absolute URL of the page, for citations. */
  url: string;
  updatedAt: Date;
};

/**
 * How well a hit answers the query. strong: clearly about it; partial: related, may not answer it; weak: only
 * loosely similar. When every hit is weak, the wiki most likely does not cover the question.
 */
export type HitStrength = "strong" | "partial" | "weak";

/** What found a hit; behind `strength`, returned with `explain` for evaluation and debugging. */
export type HitEvidence = {
  /** Best cosine similarity of the page's chunks (after the language correction), null without a vector match. */
  similarity: number | null;
  /** Largest share of the query's terms found in one chunk. */
  coverage: number;
  /** An identifier from the query (error code, command, file name) appears exactly. */
  identifier: boolean;
  /** How much of the query the title covers, 0 to 1. */
  title: number;
  /** Cosine similarity of the title alone (after the language correction), null when not among the nearest. */
  titleSimilarity: number | null;
  /**
   * How many readable passages would contain the words this page matched by chance (as if words were
   * independent): far below 1 for "vpn macos", several for "robot stop" in a robotics company.
   */
  chance: number | null;
  /** Cross-encoder score of the best passage, when reranking ran. */
  rerank: number | null;
  /** The phrasing this evidence comes from: 0 the query, 1 and up its alternatives. */
  variant?: number;
};

export type SearchHit = {
  page: SearchPageRef;
  passages: SearchPassage[];
  score: number;
  strength: HitStrength;
  evidence?: HitEvidence;
};

export type SearchInput = {
  query: string;
  /**
   * Other phrasings of the same question (a translation, the words the pages likely use), searched together
   * with `query` and merged into one list; at most `MAX_ALTERNATIVES` are used.
   */
  alternatives?: string[];
  spaceId?: string;
  /** Which knowledge to search; default `all` (shared wiki and the caller's private notes together). */
  scope?: SearchArea;
  limit?: number;
  /** Only pages changed at or after this time. */
  updatedAfter?: Date;
  /** Use the cross-encoder when it is configured and loaded (default true). */
  rerank?: boolean;
  /** Attach `evidence` to every hit. */
  explain?: boolean;
};

/** `hybrid` = vector + keyword; `keyword` = embeddings unavailable or still loading. */
export type SearchMode = "hybrid" | "keyword";

export type SearchResult = {
  hits: SearchHit[];
  mode: SearchMode;
  /** The cross-encoder ordered the hits. */
  reranked: boolean;
};
