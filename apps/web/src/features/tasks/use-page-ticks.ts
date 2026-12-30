import type { AppOutputs } from "@octavo/api";
import { type DocTask, tasksOf, withTaskDone } from "@octavo/core/chips";
import { m } from "@octavo/i18n/messages";
import { toast } from "@octavo/ui/toast";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { sessionQuery } from "#/lib/session.ts";

type Page = AppOutputs["page"]["get"];

/** Ticking checklist items without edit mode: any item for editors, one's own for everybody else. */
export type PageTicks = {
  mayTick: (task: DocTask) => boolean;
  onTick: (task: DocTask, done: boolean) => void;
};

const TICK = ["page-tick"];

export function usePageTicks(page: Pick<Page, "id" | "canEdit">): PageTicks {
  const queryClient = useQueryClient();
  const { data: session } = useSuspenseQuery(sessionQuery);
  const me = session?.user.id;
  const { id, canEdit } = page;

  const { mutate } = useMutation({
    mutationKey: TICK,
    mutationFn: ({ task, done }: { task: DocTask; done: boolean }) =>
      client.tasks.setDone({ pageId: id, index: task.index, text: task.text, done }),
    onMutate: async ({ task, done }) => {
      const key = orpc.page.get.queryKey({ input: { id } });
      await queryClient.cancelQueries({ queryKey: key });
      const show = (value: boolean) =>
        queryClient.setQueryData(key, (old) =>
          old && tasksOf(old.content)[task.index]?.text === task.text
            ? { ...old, content: withTaskDone(old.content, task.index, value) }
            : old,
        );
      show(done);
      return { key, undo: () => show(!done) };
    },
    onSuccess: ({ version }, _input, { key }) =>
      queryClient.setQueryData(key, (old) =>
        old ? { ...old, version: Math.max(old.version, version) } : old,
      ),
    onError: (error, _input, context) => {
      context?.undo();
      toast.add({ title: m.tasks_toast_not_saved(), description: errorMessage(error), type: "error" });
      // Most likely the page moved on: show what it looks like now.
      if (context) void queryClient.invalidateQueries({ queryKey: context.key });
    },
    onSettled: () => {
      // Several quick ticks: refresh once, after the last.
      if (queryClient.isMutating({ mutationKey: TICK }) > 1) return;
      void queryClient.invalidateQueries({ queryKey: orpc.tasks.key() });
    },
  });

  return useMemo(
    () => ({
      mayTick: (task) => canEdit || (task.assigneeId !== null && task.assigneeId === me),
      onTick: (task, done) => mutate({ task, done }),
    }),
    [canEdit, me, mutate],
  );
}
