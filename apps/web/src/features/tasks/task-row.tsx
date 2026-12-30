import { m } from "@octavo/i18n/messages";
import { Avatar } from "@octavo/ui/avatar";
import { Checkbox } from "@octavo/ui/checkbox";
import { cx } from "@octavo/ui/cx";
import { Link } from "@tanstack/react-router";
import { PageTile, placeName } from "#/features/notes/marks.tsx";
import { addDays, localDay, longDay, shortDay, useToday } from "./days.ts";
import { type Task, useTickTask } from "./queries.ts";

/** The day where the reader is, also while rendering on the server (whose day may differ for a moment). */
export const useDay = () => useToday() ?? localDay();

function Due({ day, done }: { day: string; done: boolean }) {
  const today = useDay();
  const late = day < today && !done;
  const label =
    day === today
      ? m.tasks_date_today()
      : day === addDays(today, 1)
        ? m.tasks_date_tomorrow()
        : shortDay(day);
  return (
    <time
      dateTime={day}
      title={longDay(day)}
      suppressHydrationWarning
      className={cx(
        "shrink-0 text-xs tabular-nums",
        late ? "font-medium text-danger" : day === today && !done ? "font-medium text-fg" : "text-subtle",
      )}
    >
      {late ? <span className="sr-only">{m.tasks_overdue()} </span> : null}
      {label}
    </time>
  );
}

export function TaskRow({ task, showPerson }: { task: Task; showPerson?: boolean }) {
  const tick = useTickTask();
  const text = task.text || m.tasks_untitled();
  const place = { isPrivate: task.isPrivate, spaceName: task.space.name };
  return (
    <li className="flex items-start gap-3">
      <Checkbox
        checked={task.done}
        disabled={!task.canTick}
        aria-label={m.tasks_tick({ task: text })}
        onCheckedChange={(done) => tick.mutate({ task, done })}
        className="relative mt-[0.95rem] after:absolute after:-inset-2.5 after:content-[''] data-[disabled]:opacity-45"
      />
      <Link
        to="/pages/$pageId"
        params={{ pageId: task.pageId }}
        className="-mr-2 flex min-w-0 flex-1 items-start gap-3 rounded-md py-3 pr-2 pl-1 transition-colors duration-(--dur-fast) hover:bg-hover"
      >
        <span className="min-w-0 flex-1">
          <span
            className={cx(
              "block text-sm [overflow-wrap:anywhere]",
              task.done ? "text-muted line-through decoration-subtle" : "font-medium text-fg",
            )}
          >
            {text}
          </span>
          <span className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-subtle">
            <PageTile
              page={{ ...place, spaceColor: task.space.color, spaceIcon: task.space.icon }}
              size={14}
            />
            <span className="truncate">{task.pageTitle || m.common_untitled()}</span>
            <span aria-hidden className="hidden sm:inline">
              ·
            </span>
            <span className="hidden shrink-0 sm:inline">{placeName(place)}</span>
          </span>
        </span>
        <span className="flex h-5 shrink-0 items-center gap-2.5">
          {task.dueOn ? <Due day={task.dueOn} done={task.done} /> : null}
          {showPerson && task.assignee ? (
            <span title={task.assignee.name}>
              <Avatar name={task.assignee.name} src={task.assignee.image} size={20} />
              <span className="sr-only">{m.tasks_assigned_to({ name: task.assignee.name })}</span>
            </span>
          ) : null}
        </span>
      </Link>
    </li>
  );
}

export function TaskList({ tasks, showPerson }: { tasks: readonly Task[]; showPerson?: boolean }) {
  return (
    <ul className="divide-y divide-line border-y border-line">
      {tasks.map((task) => (
        <TaskRow key={`${task.pageId}-${task.index}`} task={task} showPerson={showPerson} />
      ))}
    </ul>
  );
}
