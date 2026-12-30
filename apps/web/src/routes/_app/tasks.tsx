import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { taskListQuery } from "#/features/tasks/queries.ts";
import { TasksScreen } from "#/features/tasks/tasks-screen.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/tasks")({
  validateSearch: z.object({ scope: z.enum(["all"]).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ scope: search.scope ?? ("mine" as const) }),
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(taskListQuery(deps.scope)),
  head: () => ({ meta: [{ title: pageTitle(m.tasks_title()) }] }),
  component: function TasksRoute() {
    return <TasksScreen scope={Route.useSearch().scope ?? "mine"} />;
  },
});
