import type { AppOutputs } from "@octavo/api";
import { toast } from "@octavo/ui/toast";
import { useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "#/lib/errors.ts";
import { orpc } from "#/lib/orpc.ts";

export type Overview = AppOutputs["companyAi"]["overview"];
export type Skill = AppOutputs["companyAi"]["skills"][number];
export type PageKnowledge = AppOutputs["companyAi"]["page"];
export type Review = NonNullable<PageKnowledge["review"]>;
export type Gap = AppOutputs["companyAi"]["gaps"][number];
export type GapStatus = Gap["status"];

export const overviewQuery = orpc.companyAi.overview.queryOptions();
export const profileQuery = orpc.companyAi.profile.queryOptions();
export const skillsQuery = orpc.companyAi.skills.queryOptions({ input: { all: true } });
export const attentionQuery = orpc.companyAi.reviews.queryOptions({ input: { attention: true } });
export const checkedQuery = orpc.companyAi.reviews.queryOptions({ input: {} });
export const uncheckedQuery = orpc.companyAi.unchecked.queryOptions({ input: {} });
export const gapsQuery = (status: GapStatus) => orpc.companyAi.gaps.queryOptions({ input: { status } });

/** Every screen of the area reads from the same few tables, so one change refreshes them all. */
export function useRefreshAi() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: orpc.companyAi.key() });
}

export const failed = (title: string) => (error: unknown) =>
  toast.add({ title, description: errorMessage(error), type: "error" });
