import { getLocale } from "@octavo/i18n/locale";
import { timeAgo } from "#/lib/format.ts";

/** Relative time ("4 minutes ago"); the server and the browser may disagree by a tick, which is fine. */
export function TimeAgo({ date, className }: { date: Date | string; className?: string }) {
  const value = new Date(date);
  return (
    <time
      dateTime={value.toISOString()}
      title={value.toLocaleString(getLocale())}
      className={className}
      suppressHydrationWarning
    >
      {timeAgo(value)}
    </time>
  );
}
