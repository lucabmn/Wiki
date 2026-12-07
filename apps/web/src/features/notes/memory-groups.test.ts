import { getLocale } from "@octavo/i18n/locale";
import { m } from "@octavo/i18n/messages";
import { describe, expect, it } from "vite-plus/test";
import { withKind, withoutMemory } from "./memory-cache.ts";
import { dayLabel, groupTimeline, spansMonths } from "./memory-groups.ts";
import type { Memory, MemoryPages } from "./memory-params.ts";

// Monday, 7 December 2026, noon local time.
const now = new Date(2026, 11, 7, 12);
const daysAgo = (n: number) => new Date(2026, 11, 7 - n, 9);

// Labels follow the current locale, so the expected text is built the same way: "Friday", "Fri 27",
// "Fri, Nov 27", "Nov 27, 2025" and "December" in English.
const format = (options: Intl.DateTimeFormatOptions, date: Date) =>
  new Intl.DateTimeFormat(getLocale(), options).format(date);
const weekdayAndDay = (date: Date) =>
  m.notes_day_weekday_day({ weekday: format({ weekday: "short" }, date), day: date.getDate() });
const shortDate = (date: Date) => format({ weekday: "short", day: "numeric", month: "short" }, date);

describe("dayLabel", () => {
  it("names recent days and dates older ones", () => {
    expect(dayLabel(daysAgo(0), now, true)).toBe(m.notes_day_today());
    expect(dayLabel(daysAgo(1), now, true)).toBe(m.notes_day_yesterday());
    expect(dayLabel(daysAgo(3), now, true)).toBe(format({ weekday: "long" }, daysAgo(3)));
    expect(dayLabel(daysAgo(10), now, false)).toBe(weekdayAndDay(daysAgo(10)));
    expect(dayLabel(daysAgo(10), now, true)).toBe(shortDate(daysAgo(10)));
    const lastYear = new Date(2025, 10, 27);
    expect(dayLabel(lastYear, now, true)).toBe(
      format({ day: "numeric", month: "short", year: "numeric" }, lastYear),
    );
  });
});

describe("groupTimeline", () => {
  const items = [0, 0, 1, 10, 40].map((n, i) => ({ id: `m${i}`, at: daysAgo(n) }));

  it("groups consecutive items of a day and adds months for long ranges", () => {
    const months = groupTimeline(items, (m) => m.at, now);
    expect(months.map((month) => month.label)).toEqual(
      [0, 10, 40].map((n) => format({ month: "long" }, daysAgo(n))),
    );
    expect(months[0]?.days.map((d) => [d.label, d.items.length])).toEqual([
      [m.notes_day_today(), 2],
      [m.notes_day_yesterday(), 1],
    ]);
    expect(months[1]?.days[0]?.label).toBe(weekdayAndDay(daysAgo(10)));
  });

  it("keeps one unlabelled group for short ranges", () => {
    const months = groupTimeline(items.slice(0, 4), (m) => m.at, now);
    expect(months).toHaveLength(1);
    expect(months[0]?.label).toBeNull();
    expect(months[0]?.days.at(-1)?.label).toBe(shortDate(daysAgo(10)));
  });

  it("needs four weeks and a month boundary for month labels", () => {
    expect(spansMonths([daysAgo(0), daysAgo(10)])).toBe(false);
    expect(spansMonths([daysAgo(0), daysAgo(30)])).toBe(true);
    expect(spansMonths([new Date(2026, 9, 30), new Date(2026, 9, 1)])).toBe(false);
  });
});

const memory = (id: string, kind: Memory["kind"]): Memory => ({
  id,
  title: id,
  kind,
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
});

const kinds = {
  preference: 0,
  fact: 1,
  decision: 0,
  status: 0,
  pitfall: 1,
  howto: 0,
  handoff: 0,
  untyped: 1,
};
const data = (items: Memory[]): MemoryPages => ({
  pages: [{ items, total: items.length, kinds, tags: [] }],
  pageParams: [0],
});

describe("optimistic cache edits", () => {
  const list = data([memory("a", "fact"), memory("b", "pitfall"), memory("c", null)]);

  it("moves an entry to another kind and its count with it", () => {
    const next = withKind(list, "a", "decision", undefined);
    expect(next?.pages[0]?.items[0]?.kind).toBe("decision");
    expect(next?.pages[0]?.kinds).toMatchObject({ fact: 0, decision: 1 });
    expect(next?.pages[0]?.total).toBe(3);
  });

  it("drops the entry when it leaves the filtered kind", () => {
    const filtered = data([memory("b", "pitfall")]);
    const next = withKind(filtered, "b", null, "pitfall");
    expect(next?.pages[0]?.items).toHaveLength(0);
    expect(next?.pages[0]?.total).toBe(0);
    expect(next?.pages[0]?.kinds).toMatchObject({ pitfall: 0, untyped: 2 });
  });

  it("removes a deleted entry from items, total and its kind", () => {
    const next = withoutMemory(list, "c");
    expect(next?.pages[0]?.items.map((m) => m.id)).toEqual(["a", "b"]);
    expect(next?.pages[0]?.total).toBe(2);
    expect(next?.pages[0]?.kinds.untyped).toBe(0);
  });

  it("leaves the data alone when nothing changes", () => {
    expect(withKind(list, "a", "fact", undefined)).toBe(list);
    expect(withoutMemory(list, "missing")).toBe(list);
  });
});
