import { m } from "@octavo/i18n/messages";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { taskListQuery } from "./queries.ts";
import { TaskList } from "./task-row.tsx";

const SHOWN = 5;

/** The next tasks of the signed-in person as a section of the home page; nothing without any. */
export function MyTasks() {
  const id = useId();
  const { data: tasks } = useQuery(taskListQuery("mine"));
  if (!tasks?.length) return null;
  return (
    <section aria-labelledby={id} className="mt-12">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 id={id} className="text-md font-semibold text-fg">
          {m.tasks_yours()}
        </h2>
        <Link to="/tasks" className="rounded-sm text-sm text-muted hover:text-fg">
          {m.tasks_yours_all()}
        </Link>
      </div>
      <TaskList tasks={tasks.slice(0, SHOWN)} />
    </section>
  );
}
