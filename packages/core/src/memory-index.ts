import type { MemoryKind } from "./memory-kinds.ts";

/** The index stays small enough to read at the start of every conversation. */
export const MEMORY_INDEX_LIMIT = 100;
/** Tags listed in the index header. */
export const MEMORY_INDEX_TAGS = 30;

/** Rough model tokens of a text (about four characters each); good enough to show retrieval cost. */
export const approxTokens = (text: string) => Math.ceil(text.length / 4);

/** "today", "3d ago", "5w ago", "4mo ago", "2y ago". */
export function ageOf(date: Date, now: Date = new Date()): string {
  const days = Math.floor((now.getTime() - date.getTime()) / 86_400_000);
  if (days < 1) return "today";
  if (days < 14) return `${days}d ago`;
  if (days < 60) return `${Math.floor(days / 7)}w ago`;
  if (days < 730) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

/** First lines are cut here in the index; the entry itself is one fetch away. */
const FIRST_LINE_CHARS = 100;

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20)).replace(/[\s,;:.]+$/, "")} …`;
}

export type MemoryIndexItem = {
  id: string;
  title: string;
  kind: MemoryKind | null;
  firstLine: string;
  tokens: number;
  createdAt: Date;
  updatedAt: Date;
  updatedVia: string | null;
  pinned?: boolean;
  tags?: string[];
  expiresAt?: Date | null;
};

/**
 * One line per entry: `- [kind] Title #tag (id: …, 3d ago via Claude, ~120 tokens, expires 2027-03-01): first
 * line`. The age is the last update, or the creation date in a timeline; `anchorId` marks the entry a
 * timeline is centred on.
 */
export function memoryIndexLine(
  m: MemoryIndexItem,
  options: { now?: Date; time?: "updated" | "created"; anchorId?: string | null } = {},
): string {
  const title = m.title.trim() || "Untitled";
  const created = options.time === "created";
  const at = created ? m.createdAt : m.updatedAt;
  const age = created ? `created ${at.toISOString().slice(0, 10)}` : ageOf(at, options.now);
  const via = !created && m.updatedVia ? ` via ${m.updatedVia}` : "";
  const first = m.firstLine && m.firstLine !== title ? `: ${clip(m.firstLine, FIRST_LINE_CHARS)}` : "";
  const mark = options.anchorId === m.id ? "→ " : "";
  const tags = m.tags?.length ? ` ${m.tags.map((t) => `#${t}`).join(" ")}` : "";
  const expires = m.expiresAt ? `, expires ${m.expiresAt.toISOString().slice(0, 10)}` : "";
  return `- ${mark}${m.kind ? `[${m.kind}] ` : ""}${title}${tags} (id: ${m.id}, ${age}${via}, ~${m.tokens} tokens${expires})${first}`;
}

export type MemoryIndexFilters = {
  kind?: MemoryKind | "untyped" | undefined;
  since?: Date | undefined;
  until?: Date | undefined;
  tag?: string | undefined;
};

const filterText = (f: MemoryIndexFilters = {}) =>
  [
    f.kind ? (f.kind === "untyped" ? "without a kind" : `kind ${f.kind}`) : "",
    f.tag ? `tag ${f.tag}` : "",
    f.since ? `updated since ${f.since.toISOString().slice(0, 10)}` : "",
    f.until ? `updated before ${f.until.toISOString().slice(0, 10)}` : "",
  ]
    .filter(Boolean)
    .join(", ");

/**
 * The memory index exactly as `recall` without a query shows it to the AI. Lives in core so the app can
 * show the person the same text. `handoff`: the latest recent handoff, listed first on its own; pinned
 * items (already first in `items`) get their own heading; `tags`: the tags in use, so the AI reuses them.
 */
export function renderMemoryIndex(input: {
  items: MemoryIndexItem[];
  total: number;
  filters?: MemoryIndexFilters;
  handoff?: MemoryIndexItem | null;
  tags?: Array<{ tag: string; count: number }>;
  now?: Date;
}): string {
  const { total } = input;
  const handoff = input.handoff ?? null;
  const items = handoff ? input.items.filter((m) => m.id !== handoff.id) : input.items;
  const filtered = filterText(input.filters);
  if (!input.items.length && !handoff) {
    return filtered
      ? `No memory entries match (${filtered}). Call recall without filters for the whole index.`
      : "Your memory is empty: nothing has been remembered for this person yet. Use remember when you learn something worth keeping for later conversations.";
  }
  const shown = total > input.items.length ? ` (the ${input.items.length} most recent shown)` : "";
  const line = (m: MemoryIndexItem) => memoryIndexLine(m, { now: input.now });
  const pinned = items.filter((m) => m.pinned);
  const rest = items.filter((m) => !m.pinned);
  return [
    `Your memory of this person: ${plural(total, "entry", "entries")}${filtered ? ` (${filtered})` : ""}${shown}, most recently updated first. ` +
      "Tokens show what fetching an entry costs. Fetch ids for the full text (several at once with ids); pass an id to remember to update an entry.",
    ...(input.tags?.length
      ? [`Tags in use (reuse them): ${input.tags.map((t) => `${t.tag} (${t.count})`).join(", ")}`]
      : []),
    ...(handoff ? ["Latest handoff (continue from here):", line(handoff)] : []),
    ...(pinned.length ? ["Pinned by the person (always relevant):", ...pinned.map(line)] : []),
    ...(pinned.length || handoff ? (rest.length ? ["Other entries:"] : []) : []),
    ...rest.map(line),
  ].join("\n");
}

/** A timeline around one entry, oldest first, as `recall` with `around` shows it. */
export function renderMemoryTimeline(input: {
  anchor: MemoryIndexItem;
  before: MemoryIndexItem[];
  after: MemoryIndexItem[];
  kind?: MemoryKind | "untyped" | undefined;
}): string {
  const { anchor, before, after } = input;
  const title = anchor.title.trim() || "Untitled";
  const kind = input.kind
    ? `, ${input.kind === "untyped" ? "entries without a kind" : `kind ${input.kind}`}`
    : "";
  return [
    `Memory timeline around "${title}"${kind}: ${plural(before.length, "entry", "entries")} before and ${after.length} after it, in the order they were created (→ marks it).`,
    ...[...before, anchor, ...after].map((m) => memoryIndexLine(m, { time: "created", anchorId: anchor.id })),
  ].join("\n");
}

/** What `recall` says while the person has not turned AI memory on. */
export const memoryNotEnabledText = (url: string) =>
  "AI memory is not turned on for this person yet, so there is nothing to recall and remember will not store " +
  `anything. If they want you to remember things across conversations, ask them to turn it on in Octavo: ${url}`;

export type MemoryOffReason = "memoryOffWorkspace" | "memoryOffPerson" | "memoryUndecided";

/** What the AI index says while memory is off: memory entries do not exist for AI clients then. */
export function memoryOffText(reason: MemoryOffReason, url?: string): string {
  if (reason === "memoryUndecided") return memoryNotEnabledText(url ?? "Octavo > Memory");
  return reason === "memoryOffWorkspace"
    ? "AI memory is turned off for this workspace, so there are no memory entries to recall and remember " +
        "stores nothing. The person's other private notes can still be searched. A workspace owner or admin " +
        'can turn on "AI memory" in Octavo under Settings > Integrations.'
    : "The person turned AI memory off, so there are no memory entries to recall and remember stores " +
        "nothing. Their other private notes can still be searched. They can turn it back on in Octavo under " +
        "Memory (or Settings > Profile > AI memory).";
}
