import { getLocale } from "@octavo/i18n/locale";
import { m } from "@octavo/i18n/messages";

type Formatter = Intl.DateTimeFormat | Intl.NumberFormat | Intl.RelativeTimeFormat | Intl.ListFormat;
const formatters = new Map<string, Formatter>();

function cached<T extends Formatter>(
  kind: string,
  options: object | undefined,
  create: (locale: string) => T,
) {
  const locale = getLocale();
  const key = `${kind}:${locale}:${JSON.stringify(options ?? {})}`;
  let formatter = formatters.get(key) as T | undefined;
  if (!formatter) formatters.set(key, (formatter = create(locale)));
  return formatter;
}

/**
 * `Intl` formatters for the current locale, cached per locale and options. Call them while rendering:
 * a formatter created at module level would keep the language of whoever loaded the module first.
 */
export const dateTimeFormat = (options?: Intl.DateTimeFormatOptions) =>
  cached("date", options, (locale) => new Intl.DateTimeFormat(locale, options));
export const numberFormat = (options?: Intl.NumberFormatOptions) =>
  cached("number", options, (locale) => new Intl.NumberFormat(locale, options));
export const relativeTimeFormat = (options?: Intl.RelativeTimeFormatOptions) =>
  cached("relative", options, (locale) => new Intl.RelativeTimeFormat(locale, options));

/** "a.com, b.com and c.com" / "a.com, b.com und c.com": for a list inside a sentence. */
export const formatList = (items: readonly string[], options?: Intl.ListFormatOptions) =>
  cached("list", options, (locale) => new Intl.ListFormat(locale, options)).format(items);

/** "1,204" / "1.204". */
export const formatNumber = (value: number) => numberFormat().format(value);

const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

/** "3 minutes ago", "yesterday", "just now". */
export function timeAgo(date: Date | string, now = Date.now()): string {
  const seconds = Math.round((new Date(date).getTime() - now) / 1000);
  for (const [unit, size] of STEPS) {
    if (Math.abs(seconds) >= size) {
      return relativeTimeFormat({ numeric: "auto" }).format(Math.round(seconds / size), unit);
    }
  }
  return m.common_time_just_now();
}

export function greeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 5) return m.common_greeting_evening();
  if (hour < 12) return m.common_greeting_morning();
  if (hour < 18) return m.common_greeting_afternoon();
  return m.common_greeting_evening();
}

export const firstName = (name: string) => name.split(/\s+/)[0] ?? name;

/** Document title: `pageTitle(m.nav_inbox())` is "Inbox · Octavo". */
export const pageTitle = (...parts: string[]) => [...parts, "Octavo"].join(" · ");
