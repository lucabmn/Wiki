import { getLocale } from "@octavo/i18n/locale";
import { m } from "@octavo/i18n/messages";
import { describe, expect, it } from "vite-plus/test";
import { aiProvenance } from "./marks.tsx";
import { withoutMemory, withPatch, withPinnedPatch } from "./memory-cache.ts";
import { type ExportPart, mergeExportParts } from "./memory-export.ts";
import type { Memory, MemoryPage, MemoryPages } from "./memory-params.ts";

const now = new Date(2026, 11, 7, 12);
const at = (hour: number) => new Date(2026, 11, 7, hour);

const memory = (id: string, extra: Partial<Memory> = {}): Memory => ({
  id,
  title: id,
  kind: "fact",
  firstLine: "",
  excerpt: "",
  tokens: 10,
  createdAt: now,
  updatedAt: now,
  createdVia: "Claude",
  updatedVia: "Claude",
  lastReadAt: null,
  readCount: 0,
  links: [],
  linkCount: 0,
  aiEditedVia: "Claude",
  aiEditedAt: now,
  pinned: false,
  hiddenFromAi: false,
  tags: [],
  expiresAt: null,
  expired: false,
  ...extra,
});

const kinds = {
  preference: 0,
  fact: 3,
  decision: 0,
  status: 0,
  pitfall: 0,
  howto: 0,
  handoff: 0,
  untyped: 0,
};
const page = (items: Memory[], tags: MemoryPage["tags"] = []): MemoryPage => ({
  items,
  total: items.length,
  kinds: { ...kinds, fact: items.length },
  tags,
});
const pages = (items: Memory[], tags: MemoryPage["tags"] = []): MemoryPages => ({
  pages: [page(items, tags)],
  pageParams: [0],
});

describe("withPatch", () => {
  const list = pages(
    [memory("a", { tags: ["pricing"] }), memory("b", { tags: ["pricing", "board"] }), memory("c")],
    [
      { tag: "pricing", count: 2 },
      { tag: "board", count: 1 },
    ],
  );

  it("pins and hides in place without the filters", () => {
    const next = withPatch(list, "a", { pinned: true, hiddenFromAi: true }, {});
    expect(next?.pages[0]?.items[0]).toMatchObject({ id: "a", pinned: true, hiddenFromAi: true });
    expect(next?.pages[0]?.total).toBe(3);
  });

  it("recounts tags and adds new ones", () => {
    const next = withPatch(list, "b", { tags: ["board", "q1"] }, {});
    expect(next?.pages[0]?.tags).toEqual([
      { tag: "board", count: 1 },
      { tag: "pricing", count: 1 },
      { tag: "q1", count: 1 },
    ]);
  });

  it("drops an entry that leaves the tag filter, keeping the filtered tag listed", () => {
    const filtered = pages([memory("a", { tags: ["pricing"] })], [{ tag: "pricing", count: 1 }]);
    const next = withPatch(filtered, "a", { tags: [] }, { tag: "pricing" });
    expect(next?.pages[0]?.items).toHaveLength(0);
    expect(next?.pages[0]?.total).toBe(0);
    expect(next?.pages[0]?.kinds.fact).toBe(0);
    expect(next?.pages[0]?.tags).toEqual([{ tag: "pricing", count: 0 }]);
  });

  it("drops an unpinned entry under the pinned filter", () => {
    const pinned = pages([memory("a", { pinned: true })]);
    expect(withPatch(pinned, "a", { pinned: false }, { show: "pinned" })?.pages[0]?.items).toHaveLength(0);
  });

  it("removes a deleted entry's tags from the counts", () => {
    const next = withoutMemory(list, "b");
    expect(next?.pages[0]?.tags).toEqual([{ tag: "pricing", count: 1 }]);
  });
});

describe("withPinnedPatch", () => {
  const group = page([
    memory("late", { pinned: true, createdAt: at(11) }),
    memory("early", { pinned: true, createdAt: at(8) }),
  ]);

  it("adds a newly pinned entry in sort order", () => {
    const next = withPinnedPatch(group, memory("mid", { createdAt: at(10) }), { pinned: true }, {});
    expect(next?.items.map((m) => m.id)).toEqual(["late", "mid", "early"]);
    expect(next?.total).toBe(3);
  });

  it("removes an unpinned entry", () => {
    const next = withPinnedPatch(group, group.items[0] as Memory, { pinned: false }, {});
    expect(next?.items.map((m) => m.id)).toEqual(["early"]);
  });

  it("ignores pins that do not match the tag filter", () => {
    expect(withPinnedPatch(group, memory("x"), { pinned: true }, { tag: "pricing" })).toBe(group);
  });
});

// The expected text comes from the messages, so the tests hold in every language.
describe("aiProvenance", () => {
  const client = "Claude";

  it("names the AI client that wrote it", () => {
    // "Written by Claude"
    expect(aiProvenance(memory("a"))?.text).toBe(
      m.notes_ai_text({ client, editor: "", verb: "written", after: "none" }),
    );
  });

  it("says the AI edited it when a person created it", () => {
    // "Edited by Claude"
    expect(aiProvenance(memory("a", { createdVia: null }))?.text).toBe(
      m.notes_ai_text({ client, editor: "", verb: "edited", after: "none" }),
    );
  });

  it("adds a later edit by a person", () => {
    const edited = memory("a", { aiEditedAt: at(9), updatedAt: at(10), updatedVia: null });
    // "Written by Claude · edited by Jonas"
    expect(aiProvenance(edited, "Jonas")?.text).toBe(
      m.notes_ai_text({ client, editor: "Jonas", verb: "written", after: "other" }),
    );
    // "Written by the AI client Claude on Dec 7, 2026, then edited by you"
    const date = new Intl.DateTimeFormat(getLocale(), {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(at(9));
    expect(aiProvenance(edited)?.label).toBe(
      m.notes_ai_label({ client, editor: "", date, verb: "written", detail: "you" }),
    );
  });

  it("is empty without AI involvement", () => {
    expect(aiProvenance(memory("a", { aiEditedVia: null, aiEditedAt: null }))).toBeNull();
  });
});

const part = (n: number, of: number, format: ExportPart["format"], content: string): ExportPart => ({
  format,
  filename: `octavo-ai-memory-2026-12-07-part-${n}-of-${of}.${format === "json" ? "json" : "md"}`,
  mimeType: format === "json" ? "application/json" : "text/markdown",
  content,
  part: n,
  parts: of,
  entries: 1,
  totalEntries: 3,
});

describe("mergeExportParts", () => {
  it("joins JSON parts into one document", () => {
    const doc = (n: number, entries: string[]) =>
      JSON.stringify({
        schema: "octavo.ai-memory",
        part: n,
        parts: 2,
        entries: entries.map((id) => ({ id })),
      });
    const merged = mergeExportParts([
      part(1, 2, "json", doc(1, ["a", "b"])),
      part(2, 2, "json", doc(2, ["c"])),
    ]);
    expect(merged.filename).toBe("octavo-ai-memory-2026-12-07.json");
    expect(JSON.parse(merged.content)).toMatchObject({
      part: 1,
      parts: 1,
      entries: [{ id: "a" }, { id: "b" }, { id: "c" }],
    });
  });

  it("keeps one Markdown header with the counts of the whole export", () => {
    const intro = (n: number, count: number) =>
      `# AI memory export\n\nExported today. ${count} entries. Part ${n} of 2. Schema version 1.\n`;
    const merged = mergeExportParts([
      part(1, 2, "markdown", `${intro(1, 2)}\n## A\n\nOne\n\n## B\n\nTwo\n`),
      part(2, 2, "markdown", `${intro(2, 1)}\n## C\n\nIn the trash since Dec 1.\n`),
    ]);
    expect(merged.filename).toBe("octavo-ai-memory-2026-12-07.md");
    expect(merged.content).toContain("Exported today. 3 entries, 1 of them in the trash. Schema version 1.");
    expect(merged.content.match(/^# AI memory export/gm)).toHaveLength(1);
    expect(merged.content.match(/^## /gm)).toHaveLength(3);
  });

  it("returns a single part unchanged", () => {
    const single = { ...part(1, 1, "json", "{}"), filename: "x.json" };
    expect(mergeExportParts([single]).content).toBe("{}");
  });
});
