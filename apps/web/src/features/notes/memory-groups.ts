/** Groups for the memory timeline: days, and months when the list covers a long stretch of time. */

import { m } from "@octavo/i18n/messages";
import { dateTimeFormat } from "#/lib/format.ts";

export type DayGroup<T> = { key: string; label: string; date: Date; items: T[] };
export type MonthGroup<T> = { key: string; label: string | null; days: DayGroup<T>[] };

const DAY = 86_400_000;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
const monthKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}`;

const weekday = () => dateTimeFormat({ weekday: "long" });
const shortWeekday = () => dateTimeFormat({ weekday: "short" });
const shortDate = () => dateTimeFormat({ weekday: "short", day: "numeric", month: "short" });
const longDate = () => dateTimeFormat({ day: "numeric", month: "short", year: "numeric" });
const monthName = () => dateTimeFormat({ month: "long" });
const monthYear = () => dateTimeFormat({ month: "long", year: "numeric" });

/** Whole calendar days between two dates (local time), positive when `date` is in the past. */
export function daysBefore(date: Date, now: Date): number {
  return Math.round((startOfDay(now).getTime() - startOfDay(date).getTime()) / DAY);
}

/** "Today", "Yesterday", a weekday within the past week, then a date (without the month under a month label). */
export function dayLabel(date: Date, now: Date, withMonth: boolean): string {
  const days = daysBefore(date, now);
  if (days === 0) return m.notes_day_today();
  if (days === 1) return m.notes_day_yesterday();
  if (days > 1 && days < 7) return weekday().format(date);
  if (!withMonth) {
    return m.notes_day_weekday_day({ weekday: shortWeekday().format(date), day: date.getDate() });
  }
  return date.getFullYear() === now.getFullYear() ? shortDate().format(date) : longDate().format(date);
}

export function monthLabel(date: Date, now: Date): string {
  return date.getFullYear() === now.getFullYear() ? monthName().format(date) : monthYear().format(date);
}

/** Month labels pay off once the list reaches back at least four weeks and over a month boundary. */
export function spansMonths(dates: Date[]): boolean {
  if (dates.length < 2) return false;
  const times = dates.map((d) => d.getTime());
  const newest = new Date(Math.max(...times));
  const oldest = new Date(Math.min(...times));
  return newest.getTime() - oldest.getTime() >= 28 * DAY && monthKey(newest) !== monthKey(oldest);
}

/**
 * Consecutive items of the same day form one group, in list order (the list is already sorted by `dateOf`).
 * With a long range, days sit under month groups; otherwise there is one unlabelled month group.
 */
export function groupTimeline<T>(items: T[], dateOf: (item: T) => Date, now = new Date()): MonthGroup<T>[] {
  const byMonth = spansMonths(items.map(dateOf));
  const months: MonthGroup<T>[] = [];
  for (const item of items) {
    const date = dateOf(item);
    const mKey = byMonth ? monthKey(date) : "all";
    let month = months.at(-1);
    if (month?.key !== mKey) {
      month = { key: mKey, label: byMonth ? monthLabel(date, now) : null, days: [] };
      months.push(month);
    }
    const dKey = dayKey(date);
    const day = month.days.at(-1);
    if (day?.key === dKey) day.items.push(item);
    else month.days.push({ key: dKey, label: dayLabel(date, now, !byMonth), date, items: [item] });
  }
  return months;
}
