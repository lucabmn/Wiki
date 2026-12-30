import { m } from "@octavo/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { SkillsScreen } from "#/features/ai/skills-screen.tsx";
import { skillsQuery } from "#/features/ai/queries.ts";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/ai/skills")({
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(skillsQuery),
  head: () => ({ meta: [{ title: pageTitle(m.ai_tab_skills(), m.nav_ai()) }] }),
  component: SkillsScreen,
});
