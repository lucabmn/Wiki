import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { EmptyState } from "@octavo/ui/empty-state";
import { Select } from "@octavo/ui/select";
import { Skeleton } from "@octavo/ui/skeleton";
import { Tabs } from "@octavo/ui/tabs";
import { ListChecks } from "@phosphor-icons/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Screen } from "#/components/shell/screen.tsx";
import { AddTask } from "./add-task.tsx";
import { groupTasks, type TaskGroup } from "./group.ts";
import { type Task, taskListQuery, type TaskScope } from "./queries.ts";
import { TaskList, useDay } from "./task-row.tsx";

const GROUPS: Record<TaskGroup, () => string> = {
  overdue: m.tasks_group_overdue,
  today: m.tasks_group_today,
  week: m.tasks_group_week,
  later: m.tasks_group_later,
  none: m.tasks_group_none,
};

function Nothing({ scope }: { scope: TaskScope }) {
  return (
    <EmptyState
      title={scope === "mine" ? m.tasks_empty_mine_title() : m.tasks_empty_all_title()}
      description={scope === "mine" ? m.tasks_empty_mine_body() : m.tasks_empty_all_body()}
      art={<ListChecks size={56} weight="thin" aria-hidden className="text-line-strong" />}
    />
  );
}

function Loading() {
  return (
    <div className="flex flex-col gap-3 py-3" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}

function Failed({ retry }: { retry: () => void }) {
  return (
    <div className="flex items-center gap-3 py-5 text-sm text-muted">
      {m.tasks_load_failed()}
      <Button size="sm" onClick={retry}>
        {m.common_try_again()}
      </Button>
    </div>
  );
}

function Group({ title, tone, children }: { title: string; tone?: "danger"; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mt-8 first:mt-2">
      <h2
        id={id}
        className={tone ? "mb-2 text-md font-semibold text-danger" : "mb-2 text-md font-semibold text-fg"}
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

function DoneTasks({ scope, assigneeId }: { scope: TaskScope; assigneeId?: string }) {
  const { data, isPending, isError, refetch } = useQuery(taskListQuery(scope, { done: true, assigneeId }));
  return (
    <Group title={m.tasks_group_done()}>
      {isPending ? (
        <Loading />
      ) : isError ? (
        <Failed retry={() => void refetch()} />
      ) : data.length ? (
        <TaskList tasks={data} showPerson={scope === "all"} />
      ) : (
        <p className="text-sm text-muted">{m.tasks_done_empty()}</p>
      )}
    </Group>
  );
}

const EVERYONE = "everyone";

/** Whose tasks "All" shows: the people who have open ones. */
function PersonFilter({
  tasks,
  value,
  onChange,
}: {
  tasks: readonly Task[];
  value: string | undefined;
  onChange: (id: string | undefined) => void;
}) {
  const people = new Map(tasks.flatMap(({ assignee }) => (assignee ? [[assignee.id, assignee.name]] : [])));
  if (people.size < 2 && !value) return null;
  return (
    <div className="w-52">
      <Select
        aria-label={m.tasks_person_filter()}
        value={value ?? EVERYONE}
        onValueChange={(id) => onChange(id === EVERYONE ? undefined : id)}
        options={[
          { value: EVERYONE, label: m.tasks_person_everyone() },
          ...[...people]
            .map(([id, name]) => ({ value: id as string, label: name as string }))
            .sort((a, b) => a.label.localeCompare(b.label)),
        ]}
      />
    </div>
  );
}

function OpenTasks({ scope }: { scope: TaskScope }) {
  const today = useDay();
  const [person, setPerson] = useState<string | undefined>();
  const [showDone, setShowDone] = useState(false);
  const everyone = useQuery(taskListQuery(scope));
  const filtered = useQuery({
    ...taskListQuery(scope, { assigneeId: person }),
    enabled: person !== undefined,
    placeholderData: keepPreviousData,
  });
  const { data, isPending, isError, refetch } = person ? filtered : everyone;

  if (isPending) return <Loading />;
  if (isError) return <Failed retry={() => void refetch()} />;
  return (
    <>
      {scope === "all" ? (
        <PersonFilter tasks={everyone.data ?? []} value={person} onChange={setPerson} />
      ) : null}
      {data.length ? (
        <div className={scope === "all" ? "mt-6" : undefined}>
          {groupTasks(data, today).map(({ group, tasks }) => (
            <Group key={group} title={GROUPS[group]()} tone={group === "overdue" ? "danger" : undefined}>
              <TaskList tasks={tasks} showPerson={scope === "all"} />
            </Group>
          ))}
        </div>
      ) : (
        <Nothing scope={scope} />
      )}
      {showDone ? <DoneTasks scope={scope} assigneeId={person} /> : null}
      <div className="mt-6 flex justify-center">
        <Button variant="ghost" size="sm" aria-expanded={showDone} onClick={() => setShowDone((on) => !on)}>
          {showDone ? m.tasks_done_hide() : m.tasks_done_show()}
        </Button>
      </div>
    </>
  );
}

/** Checklist items with a person or a day from every page the reader can open. */
export function TasksScreen({ scope }: { scope: TaskScope }) {
  const navigate = useNavigate();
  return (
    <Screen title={m.tasks_title()}>
      <Tabs<TaskScope>
        variant="pills"
        className="mt-6"
        value={scope}
        onValueChange={(next) =>
          navigate({ to: "/tasks", search: next === "all" ? { scope: next } : {}, replace: true })
        }
        items={[
          {
            value: "mine",
            label: m.tasks_scope_mine(),
            content: (
              <>
                <AddTask />
                <OpenTasks scope="mine" />
              </>
            ),
          },
          { value: "all", label: m.tasks_scope_all(), content: <OpenTasks scope="all" /> },
        ]}
      />
    </Screen>
  );
}
