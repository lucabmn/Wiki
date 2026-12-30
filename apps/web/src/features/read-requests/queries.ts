import type { AppOutputs } from "@octavo/api";
import { useQueryClient } from "@tanstack/react-query";
import { localDay } from "#/features/tasks/days.ts";
import { dateTimeFormat } from "#/lib/format.ts";
import { orpc } from "#/lib/orpc.ts";

export type ReadPeople = AppOutputs["readRequests"]["people"];
export type AskedPerson = ReadPeople["people"][number];

/** For the home page: what the person still has to confirm. */
export const toReadQuery = orpc.readRequests.mine.queryOptions({ input: { limit: 5 } });

export function useRefreshReads() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.readRequests.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.inbox.key() }),
    ]);
}

export const formatMoment = (date: Date) =>
  dateTimeFormat({ dateStyle: "medium", timeStyle: "short" }).format(date);

export const isOverdue = (dueOn: string | null) => dueOn !== null && dueOn < localDay();
