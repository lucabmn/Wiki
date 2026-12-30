import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { IconButton } from "@octavo/ui/icon-button";
import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { dateTimeFormat } from "#/lib/format.ts";
import { addDays, localDay, longDay, nextMonday, weekday } from "./days.ts";

const monthOf = (day: string) => day.slice(0, 7);
const firstOf = (day: string) => `${monthOf(day)}-01`;

/** The last day of the month `months` after the one of `day`. */
function lastOf(day: string, months = 0): string {
  const date = new Date(`${firstOf(day)}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + months + 1, 0);
  return date.toISOString().slice(0, 10);
}

/** The day `months` later, or the last one of that month. */
function addMonths(day: string, months: number): string {
  const last = lastOf(day, months);
  const same = `${monthOf(last)}-${day.slice(8)}`;
  return same < last ? same : last;
}

const quickClass =
  "h-8 flex-1 rounded-md border border-line px-2 text-sm whitespace-nowrap text-fg transition-colors duration-(--dur-fast) hover:border-line-strong hover:bg-hover [@media(pointer:coarse)]:h-10";

/** Today, tomorrow, next Monday, or any day of a month. Arrow keys move in the calendar, Escape cancels. */
export function DatePicker({
  value,
  onPick,
  onClear,
  onCancel,
}: {
  value: string | null;
  onPick: (day: string) => void;
  onClear?: () => void;
  onCancel: () => void;
}) {
  const [today] = useState(() => localDay());
  const [cursor, setCursor] = useState(value ?? today);
  const grid = useRef<HTMLDivElement>(null);
  /** Move the focus with the cursor: after keys and on opening, not when the month is flipped by click. */
  const follow = useRef(true);

  useEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });
  }, [cursor]);

  const start = addDays(firstOf(cursor), -weekday(firstOf(cursor)));
  const weeks = Math.ceil((weekday(firstOf(cursor)) + Number(lastOf(cursor).slice(8))) / 7);
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));

  const onKeyDown = (event: KeyboardEvent) => {
    const next = {
      ArrowLeft: () => addDays(cursor, -1),
      ArrowRight: () => addDays(cursor, 1),
      ArrowUp: () => addDays(cursor, -7),
      ArrowDown: () => addDays(cursor, 7),
      Home: () => addDays(cursor, -weekday(cursor)),
      End: () => addDays(cursor, 6 - weekday(cursor)),
      PageUp: () => addMonths(cursor, -1),
      PageDown: () => addMonths(cursor, 1),
    }[event.key];
    if (!next) return;
    event.preventDefault();
    follow.current = true;
    setCursor(next());
  };

  return (
    <div
      className="w-[min(18rem,calc(100vw-1.5rem))] p-2.5"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      <div className="flex gap-1.5">
        <button type="button" className={quickClass} onClick={() => onPick(today)}>
          {m.tasks_date_today()}
        </button>
        <button type="button" className={quickClass} onClick={() => onPick(addDays(today, 1))}>
          {m.tasks_date_tomorrow()}
        </button>
        <button type="button" className={quickClass} onClick={() => onPick(nextMonday(today))}>
          {m.tasks_date_next_week()}
        </button>
      </div>
      <div className="mt-2.5 flex items-center justify-between">
        <span className="pl-1.5 text-sm font-medium text-fg" aria-live="polite">
          {dateTimeFormat({ month: "long", year: "numeric", timeZone: "UTC" }).format(
            new Date(`${cursor}T00:00:00Z`),
          )}
        </span>
        <span className="flex">
          <IconButton
            label={m.tasks_month_previous()}
            size="sm"
            className="[@media(pointer:coarse)]:size-10"
            onClick={() => setCursor(addMonths(cursor, -1))}
          >
            <CaretLeft size={14} />
          </IconButton>
          <IconButton
            label={m.tasks_month_next()}
            size="sm"
            className="[@media(pointer:coarse)]:size-10"
            onClick={() => setCursor(addMonths(cursor, 1))}
          >
            <CaretRight size={14} />
          </IconButton>
        </span>
      </div>
      <div aria-hidden className="mt-1 grid grid-cols-7 text-center text-xs text-subtle">
        {days.slice(0, 7).map((day) => (
          <span key={day} className="py-1">
            {dateTimeFormat({ weekday: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`))}
          </span>
        ))}
      </div>
      {/* Plain buttons with their full date as a name; one of them is in the tab order. */}
      <div ref={grid} className="grid grid-cols-7" onKeyDown={onKeyDown}>
        {days.map((day) => (
          <button
            key={day}
            type="button"
            tabIndex={day === cursor ? 0 : -1}
            aria-label={longDay(day)}
            aria-pressed={day === value}
            aria-current={day === today ? "date" : undefined}
            onClick={() => onPick(day)}
            className={cx(
              "relative flex h-8 items-center justify-center rounded-md text-sm tabular-nums [@media(pointer:coarse)]:h-10",
              day === value
                ? "bg-ink font-medium text-on-ink"
                : monthOf(day) === monthOf(cursor)
                  ? "text-fg hover:bg-hover"
                  : "text-subtle hover:bg-hover",
            )}
          >
            {Number(day.slice(8))}
            {day === today ? (
              <span aria-hidden className="absolute bottom-1 h-0.5 w-3 rounded-pill bg-mark" />
            ) : null}
          </button>
        ))}
      </div>
      {onClear ? (
        <button
          type="button"
          onClick={onClear}
          className="mt-1.5 h-8 w-full rounded-md text-sm text-muted hover:bg-hover hover:text-fg [@media(pointer:coarse)]:h-10"
        >
          {m.tasks_date_remove()}
        </button>
      ) : null}
    </div>
  );
}
