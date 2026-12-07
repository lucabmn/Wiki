import type { MemoryKind } from "@octavo/db/schema";

export type { MemoryKind };

/**
 * What each memory kind is for: `label` for the app, `hint` for the AI (tool descriptions). Pure, so the web
 * app can import it. The database enum is `MEMORY_KINDS` in @octavo/db/schema; the Record keeps both in step.
 */
export const MEMORY_KIND_INFO: Record<MemoryKind, { label: string; hint: string }> = {
  preference: { label: "Preference", hint: "how the person likes things done (answers, formats, tools)" },
  fact: { label: "Fact", hint: "stable facts about them, their role, team or work" },
  decision: { label: "Decision", hint: "something decided, with the reason" },
  status: { label: "Status", hint: "where ongoing work stands; goes stale, so update it" },
  pitfall: { label: "Pitfall", hint: "a mistake or trap to avoid next time" },
  howto: { label: "How-to", hint: "steps that worked for a recurring task" },
  handoff: {
    label: "Handoff",
    hint: "end of a longer conversation: done, learned, open next steps; expires after 90 days",
  },
};

export const MEMORY_KINDS = Object.keys(MEMORY_KIND_INFO) as [MemoryKind, ...MemoryKind[]];

export const isMemoryKind = (value: unknown): value is MemoryKind =>
  typeof value === "string" && Object.hasOwn(MEMORY_KIND_INFO, value);
