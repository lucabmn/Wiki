import { dayOfHref, personOfHref } from "@octavo/core/chips";
import { m } from "@octavo/i18n/messages";
import { longDay, shortDay, useToday } from "#/features/tasks/days.ts";

function DayChip({ href, day, label }: { href: string; day: string; label: string }) {
  const today = useToday();
  const overdue = today !== null && day < today;
  return (
    <span
      className="chip"
      data-chip="date"
      data-href={href}
      data-label={label}
      data-overdue={overdue || undefined}
      title={longDay(day)}
    >
      {/* Only an open checklist item can be late; content.css shows the word there. */}
      {overdue ? <span className="chip-late">{m.tasks_overdue()} </span> : null}
      {shortDay(day)}
    </span>
  );
}

/** A person or day in the read view, or null for an ordinary link. Neither has a page to open. */
export function chipFor(href: string, label: string) {
  const day = dayOfHref(href);
  if (day) return <DayChip href={href} day={day} label={label} />;
  if (!personOfHref(href)) return null;
  return (
    <span className="chip" data-chip="person" data-href={href} data-label={label}>
      {label}
    </span>
  );
}
