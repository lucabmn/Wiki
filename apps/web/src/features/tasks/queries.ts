import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { toast } from "@octavo/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { storedDay } from "./days.ts";

export type Task = AppOutputs["tasks"]["list"][number];
export type TaskScope = "mine" | "all";

export const taskListQuery = (
  scope: TaskScope,
  { done = false, assigneeId }: { done?: boolean; assigneeId?: string } = {},
) => orpc.tasks.list.queryOptions({ input: { scope, done, assigneeId, limit: 200 } });

/** `{ open }`: how many open tasks the signed-in person has. */
export const openTasksQuery = orpc.tasks.count.queryOptions();

const isSame = (a: Task, b: Task) => a.pageId === b.pageId && a.index === b.index && a.text === b.text;

/**
 * Ticks a task from a list. The row stays where it is, struck through, so a wrong click can be taken back;
 * the next visit to the list leaves it out.
 */
export function useTickTask() {
  const queryClient = useQueryClient();
  const show = (task: Task, done: boolean) =>
    queryClient.setQueriesData<Task[]>({ queryKey: orpc.tasks.list.key() }, (rows) =>
      rows?.map((row) => (isSame(row, task) ? { ...row, done } : row)),
    );
  return useMutation({
    mutationFn: ({ task, done }: { task: Task; done: boolean }) =>
      client.tasks.setDone({ pageId: task.pageId, index: task.index, text: task.text, done }),
    onMutate: async ({ task, done }) => {
      await queryClient.cancelQueries({ queryKey: orpc.tasks.list.key() });
      show(task, done);
    },
    onError: (error, { task, done }) => {
      show(task, !done);
      toast.add({ title: m.tasks_toast_not_saved(), description: errorMessage(error), type: "error" });
      void queryClient.invalidateQueries({ queryKey: orpc.tasks.list.key() });
    },
    onSuccess: (_result, { task }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: orpc.tasks.list.key(), refetchType: "none" }),
        queryClient.invalidateQueries({ queryKey: openTasksQuery.queryKey }),
        queryClient.invalidateQueries({ queryKey: orpc.page.get.key({ input: { id: task.pageId } }) }),
      ]),
  });
}

/** Adds a task to the person's own private note and shows it in the lists. */
export function useAddTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (task: { text: string; dueOn: string | null }) =>
      client.tasks.addOwn({
        text: task.text,
        due: task.dueOn ? { day: task.dueOn, label: storedDay(task.dueOn) } : null,
        noteTitle: m.tasks_note_title(),
      }),
    onSuccess: ({ pageId }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: orpc.tasks.key() }),
        queryClient.invalidateQueries({ queryKey: orpc.notes.key() }),
        queryClient.invalidateQueries({ queryKey: orpc.page.tree.key() }),
        queryClient.invalidateQueries({ queryKey: orpc.page.get.key({ input: { id: pageId } }) }),
      ]),
    onError: (error) =>
      toast.add({ title: m.tasks_toast_not_added(), description: errorMessage(error), type: "error" }),
  });
}
