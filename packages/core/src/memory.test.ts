import { describe, expect, it } from "vite-plus/test";
import {
  ageOf,
  approxTokens,
  type MemoryIndexItem,
  renderMemoryIndex,
  renderMemoryTimeline,
} from "./memory-index.ts";
import { MEMORY_KIND_INFO, MEMORY_KINDS } from "./memory-kinds.ts";
import { firstLineOf } from "./memory.ts";
import { MAX_MEMORY_TAGS, normalizeTags } from "./memory-options.ts";
import { memoryNoticeLink, memoryNoticeTitle } from "./notices.ts";

const NOW = new Date("2026-12-07T12:00:00Z");
const item = (id: string, daysAgo: number, extra: Partial<MemoryIndexItem> = {}): MemoryIndexItem => ({
  id,
  title: `Entry ${id}`,
  kind: null,
  firstLine: `About ${id}.`,
  tokens: 12,
  createdAt: new Date(NOW.getTime() - (daysAgo + 1) * 86_400_000),
  updatedAt: new Date(NOW.getTime() - daysAgo * 86_400_000),
  updatedVia: "Claude",
  ...extra,
});

describe("memory index text", () => {
  it("shows kind, title, id, age, client, tokens and first line per entry", () => {
    const text = renderMemoryIndex({
      items: [item("a", 0, { kind: "decision" }), item("b", 20, { updatedVia: null, firstLine: "Entry b" })],
      total: 2,
      now: NOW,
    });
    expect(text.split("\n")).toEqual([
      expect.stringMatching(/^Your memory of this person: 2 entries, most recently updated first\./),
      "- [decision] Entry a (id: a, today via Claude, ~12 tokens): About a.",
      "- Entry b (id: b, 2w ago, ~12 tokens)",
    ]);
  });

  it("says how many are shown, which filters apply, and when nothing matches", () => {
    expect(renderMemoryIndex({ items: [item("a", 1)], total: 140, now: NOW })).toContain(
      "140 entries (the 1 most recent shown)",
    );
    expect(
      renderMemoryIndex({ items: [item("a", 1)], total: 1, filters: { kind: "status" }, now: NOW }),
    ).toContain("1 entry (kind status)");
    expect(renderMemoryIndex({ items: [], total: 0 })).toMatch(/memory is empty/);
    expect(
      renderMemoryIndex({ items: [], total: 0, filters: { since: new Date("2026-12-01T00:00:00Z") } }),
    ).toBe(
      "No memory entries match (updated since 2026-12-01). Call recall without filters for the whole index.",
    );
  });

  it("renders a timeline oldest first with the anchor marked", () => {
    const text = renderMemoryTimeline({
      before: [item("a", 9)],
      anchor: item("b", 5, { kind: "fact" }),
      after: [],
    });
    expect(text.split("\n")).toEqual([
      'Memory timeline around "Entry b": 1 entry before and 0 after it, in the order they were created (→ marks it).',
      "- Entry a (id: a, created 2026-11-27, ~12 tokens): About a.",
      "- → [fact] Entry b (id: b, created 2026-12-01, ~12 tokens): About b.",
    ]);
  });

  it("cuts long first lines at a word", () => {
    const long =
      "Mara decided to keep weekly release trains until the end of harvest season, because customers expect fixes.";
    const [, line] = renderMemoryIndex({
      items: [item("a", 1, { firstLine: long })],
      total: 1,
      now: NOW,
    }).split("\n");
    expect(line).toBe(
      "- Entry a (id: a, 1d ago via Claude, ~12 tokens): Mara decided to keep weekly release trains until the end of harvest season, because customers …",
    );
  });

  it("estimates tokens and ages", () => {
    expect(approxTokens("abcde")).toBe(2);
    expect(ageOf(new Date(NOW.getTime() - 3 * 86_400_000), NOW)).toBe("3d ago");
    expect(ageOf(new Date(NOW.getTime() - 100 * 86_400_000), NOW)).toBe("3mo ago");
    expect(MEMORY_KINDS).toEqual(["preference", "fact", "decision", "status", "pitfall", "howto", "handoff"]);
    expect(Object.values(MEMORY_KIND_INFO).every((k) => k.label && k.hint)).toBe(true);
  });
});

describe("firstLineOf", () => {
  it("returns the first line of content as plain words", () => {
    expect(firstLineOf("\n## Status\n\nMore.")).toBe("Status");
    expect(firstLineOf("- [x] See [On-call rotation](/pages/abc) and **ask** `Jonas`.")).toBe(
      "See On-call rotation and ask Jonas.",
    );
    expect(firstLineOf("> [!NOTE] Prefers *short* answers, <u>always</u>.")).toBe(
      "Prefers short answers, always.",
    );
  });

  it("drops Markdown escapes", () => {
    expect(firstLineOf(String.raw`Key: \[redacted\], see \[\[Nothing\]\]`)).toBe(
      "Key: [redacted], see [[Nothing]]",
    );
  });

  it("keeps underscores and asterisks that are not emphasis", () => {
    expect(firstLineOf("File Q3_report_final.pdf, rate 2 * 3")).toBe("File Q3_report_final.pdf, rate 2 * 3");
  });
});

describe("memory index: pins, handoff, tags and expiry", () => {
  it("lists the handoff on top, pinned entries next, then the rest, with the tags in use", () => {
    const handoff = item("h", 2, { kind: "handoff", title: "Handoff: pricing memo", tags: ["pricing"] });
    const text = renderMemoryIndex({
      items: [item("p", 30, { pinned: true, kind: "preference" }), handoff, item("x", 1)],
      total: 3,
      handoff,
      tags: [
        { tag: "pricing", count: 2 },
        { tag: "writing", count: 1 },
      ],
      now: NOW,
    });
    expect(text.split("\n").slice(1)).toEqual([
      "Tags in use (reuse them): pricing (2), writing (1)",
      "Latest handoff (continue from here):",
      "- [handoff] Handoff: pricing memo #pricing (id: h, 2d ago via Claude, ~12 tokens): About h.",
      "Pinned by the person (always relevant):",
      "- [preference] Entry p (id: p, 4w ago via Claude, ~12 tokens): About p.",
      "Other entries:",
      "- Entry x (id: x, 1d ago via Claude, ~12 tokens): About x.",
    ]);
  });

  it("shows the expiry date and stays unchanged without pins, handoff or tags", () => {
    const expiring = item("e", 0, { expiresAt: new Date("2027-03-01T00:00:00Z"), tags: ["a", "b"] });
    expect(renderMemoryIndex({ items: [expiring], total: 1, now: NOW }).split("\n")[1]).toBe(
      "- Entry e #a #b (id: e, today via Claude, ~12 tokens, expires 2027-03-01): About e.",
    );
    const plain = renderMemoryIndex({ items: [item("a", 0)], total: 1, now: NOW });
    expect(plain.split("\n")).toHaveLength(2);
  });

  it("names a tag filter and says what to do when nothing matches", () => {
    expect(renderMemoryIndex({ items: [], total: 0, filters: { tag: "atlas" }, now: NOW })).toMatch(
      /No memory entries match \(tag atlas\)/,
    );
  });

  it("knows the handoff kind", () => {
    expect(MEMORY_KIND_INFO.handoff.label).toBe("Handoff");
  });
});

describe("normalizeTags", () => {
  it("lower-cases, trims, de-duplicates and keeps at most five", () => {
    expect(normalizeTags([" Atlas ", "#atlas", "Q1 Planning", "a,b", "x", "y", "z"])).toEqual([
      "atlas",
      "q1-planning",
      "a-b",
      "x",
      "y",
    ]);
  });

  it("drops what is not a word character and cuts at 32 characters", () => {
    expect(normalizeTags(["Arbeit & Rolle", "!!!", "", "größe", `${"long".repeat(10)}`])).toEqual([
      "arbeit-rolle",
      "größe",
      "long".repeat(8),
    ]);
    expect(normalizeTags(undefined)).toEqual([]);
    expect(MAX_MEMORY_TAGS).toBe(5);
  });
});

describe("memory notices", () => {
  it("counts per client and day in one title, without content", () => {
    expect(memoryNoticeTitle({ client: "Claude", day: "2026-12-07", created: 3 })).toBe(
      "Claude remembered 3 things",
    );
    expect(memoryNoticeTitle({ client: "Claude", day: "2026-12-07", created: 1 })).toBe(
      "Claude remembered 1 thing",
    );
    expect(
      memoryNoticeTitle({ client: "Langdock", day: "2026-12-07", created: 2, updated: 1, forgotten: 1 }),
    ).toBe("Langdock remembered 2 things, updated 1 and forgot 1");
    expect(memoryNoticeTitle({ client: "Claude", day: "2026-12-07", updated: 2 })).toBe(
      "Claude updated 2 memories",
    );
    expect(memoryNoticeLink({ client: "Claude Code", day: "2026-12-07" })).toBe(
      "/memory?via=Claude+Code&since=2026-12-07",
    );
  });

  it("words a client without a name itself and does not filter by it", () => {
    expect(memoryNoticeTitle({ day: "2026-12-07", forgotten: 1 })).toBe("An AI client forgot 1 thing");
    expect(memoryNoticeLink({ day: "2026-12-07" })).toBe("/memory?since=2026-12-07");
    expect(memoryNoticeLink({ client: "An AI client", day: "2026-12-07" })).toBe("/memory?since=2026-12-07");
  });
});
