import { createFileRoute } from "@tanstack/react-router";
import { AiLayout } from "#/features/ai/ai-layout.tsx";
import { overviewQuery } from "#/features/ai/queries.ts";

export const Route = createFileRoute("/_app/ai")({
  loader: ({ context }) => context.queryClient.ensureQueryData(overviewQuery),
  component: AiLayout,
});
