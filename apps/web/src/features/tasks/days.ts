import { useSyncExternalStore } from "react";
import { dateTimeFormat } from "#/lib/format.ts";

/** Calendar days as `2027-01-15`: comparable as text and free of time zones. */
export function localDay(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const utc = (day: string) => new Date(`${day}T00:00:00Z`);

export function addDays(day: string, days: number): string {
  const date = utc(day);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** 0 is Monday. */
export const weekday = (day: string) => (utc(day).getUTCDay() + 6) % 7;

export const endOfWeek = (day: string) => addDays(day, 6 - weekday(day));
export const nextMonday = (day: string) => addDays(day, 7 - weekday(day));

/** "15 Jan", with the year when it is not the current one. */
export function shortDay(day: string): string {
  const sameYear = day.startsWith(`${new Date().getFullYear()}-`);
  return dateTimeFormat({
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(utc(day));
}

/** "Friday, 15 January 2027". */
export const longDay = (day: string) =>
  dateTimeFormat({ dateStyle: "full", timeZone: "UTC" }).format(utc(day));

/** The text stored with a date, readable wherever the page is opened as plain text. */
export const storedDay = (day: string) =>
  dateTimeFormat({ day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(utc(day));

function onDayChange(notify: () => void) {
  const id = window.setInterval(notify, 60_000);
  document.addEventListener("visibilitychange", notify);
  return () => {
    window.clearInterval(id);
    document.removeEventListener("visibilitychange", notify);
  };
}

/** Today where the reader is; null while rendering on the server, which does not know. */
export const useToday = () =>
  useSyncExternalStore<string | null>(
    onDayChange,
    () => localDay(),
    () => null,
  );
