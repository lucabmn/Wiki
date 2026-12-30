import type { McpServer } from "@modelcontextprotocol/server";
import { tasksOf } from "@octavo/core/chips";
import { DomainError } from "@octavo/core/errors";
import { getPage } from "@octavo/core/pages";
import { listPeople } from "@octavo/core/people";
import { hasScope } from "@octavo/core/principal";
import { proposeChange } from "@octavo/core/proposals";
import { isSkillPage } from "@octavo/core/skill-pages";
import { listTasks, setTaskDone, type TaskFilter } from "@octavo/core/tasks";
import { z } from "zod";
import { pageUrl, type ToolContext } from "../context.ts";
import { runTool, ToolFailure, type ToolOutcome } from "../guard.ts";
import { pageNotFound, parsePageRef } from "../resolve.ts";
import { awaiting, needsReview, writeAnnotations } from "./write.ts";

const listOutput = z.object({
  tasks: z.array(
    z.object({
      page: z.object({ id: z.string(), title: z.string(), url: z.string() }),
      index: z.number().describe("Position of the checklist item on its page; complete_task needs it."),
      text: z.string(),
      done: z.boolean(),
      due: z.string().nullable().describe("The day it is due, YYYY-MM-DD."),
      assignee: z.object({ id: z.string(), name: z.string() }).nullable(),
      private: z.boolean(),
    }),
  ),
});

const completeOutput = z.object({
  /** "awaiting_approval": nothing changed yet; the person approves the proposal in Octavo. */
  status: z.enum(["done", "awaiting_approval"]),
  page: z.object({ id: z.string(), title: z.string(), url: z.string() }),
  index: z.number(),
  text: z.string(),
  done: z.boolean(),
  version: z.number(),
  proposal: z.object({ id: z.string(), url: z.string() }).nullable(),
});
type CompleteResult = z.infer<typeof completeOutput>;

/** "me", "everyone", a person's id or a name that fits exactly one person. */
async function filterFor(ctx: ToolContext, who: string): Promise<TaskFilter> {
  const wanted = who.toLowerCase();
  if (wanted === "me" || who === ctx.principal.userId) return { scope: "mine" };
  if (wanted === "everyone") return { scope: "all" };
  if (!hasScope(ctx.principal, "wiki:read")) return { scope: "all", assigneeId: who };
  const found = await listPeople(ctx.db, ctx.principal, { q: who });
  const exact = found.filter((p) => p.name.toLowerCase() === wanted);
  const people = exact.length ? exact : found;
  if (people.length > 1) {
    throw new ToolFailure(
      "invalid",
      `Several people are called "${who}": ${people.map((p) => `${p.name} (${p.id})`).join(", ")}. Pass the id.`,
    );
  }
  // Without a match by name it is an id; an unknown one simply has no tasks.
  return { scope: "all", assigneeId: people[0]?.id ?? who };
}

export function registerTaskTools(server: McpServer, ctx: ToolContext) {
  server.registerTool(
    "list_tasks",
    {
      title: "List tasks",
      description:
        "What is to do, by whom and until when: checklist items on pages that name a person or a due day, of " +
        "every page the connected person can read. Open tasks come by due day, overdue ones first. To create a " +
        "task, add a checklist item to a page with update_page or create_page.",
      inputSchema: z.object({
        who: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .default("me")
          .describe('"me" (the connected person), "everyone", or one person by name or id.'),
        done: z.boolean().default(false).describe("true: tasks that are done instead of open ones."),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      outputSchema: listOutput,
      annotations: { title: "List tasks", readOnlyHint: true, openWorldHint: false, idempotentHint: true },
    },
    ({ who, done, limit }) =>
      runTool(ctx, { action: "ai.list_tasks", access: "read", request: { limit } }, async () => {
        const items = await listTasks(ctx.db, ctx.principal, { ...(await filterFor(ctx, who)), done, limit });
        const tasks = items.map((t) => ({
          page: { id: t.pageId, title: t.pageTitle, url: pageUrl(ctx, t.pageId) },
          index: t.index,
          text: t.text,
          done: t.done,
          due: t.dueOn,
          assignee: t.assignee ? { id: t.assignee.id, name: t.assignee.name } : null,
          private: t.isPrivate,
        }));
        const lines = tasks.map(
          (t) =>
            `- [${t.done ? "x" : " "}] ${t.text || "(no text)"}${t.assignee ? `, ${t.assignee.name}` : ""}${t.due ? `, due ${t.due}` : ""}` +
            `\n  page: "${t.page.title}" (${t.page.id}), index: ${t.index}${t.private ? ", private note" : ""}\n  url: ${t.page.url}`,
        );
        const privateCount = tasks.filter((t) => t.private).length;
        return {
          text: lines.length ? lines.join("\n") : done ? "No tasks are done yet." : "No open tasks.",
          structured: { tasks },
          metadata: { resultCount: tasks.length, ...(privateCount ? { privateCount } : {}) },
          private: privateCount > 0,
        };
      }),
  );

  server.registerTool(
    "complete_task",
    {
      title: "Tick a task",
      description:
        "Tick one checklist item of a page as done, or open it again. Pass page, index and text exactly as " +
        "list_tasks returned them; when the page has changed there since, nothing happens and you list the tasks " +
        "again. Only do it when the person says the task is done. When the workspace has AI changes approved " +
        'first, the result has status "awaiting_approval": the tick applies once the person approves it in ' +
        "their Inbox.",
      inputSchema: z.object({
        page: z.string().trim().min(1).max(2000).describe("The page id (or URL) from list_tasks."),
        index: z.number().int().min(0).max(100_000).describe("The task's index from list_tasks."),
        text: z.string().max(100_000).describe("The task's text from list_tasks."),
        done: z.boolean().default(true).describe("false opens a done task again."),
      }),
      outputSchema: completeOutput,
      annotations: { ...writeAnnotations("Tick a task", false), idempotentHint: true },
    },
    ({ page: ref, index, text, done }) =>
      runTool(
        ctx,
        { action: "ai.complete_task", access: "content", request: {}, publicRequest: { ref, index, done } },
        async (): Promise<ToolOutcome<CompleteResult>> => {
          const id = parsePageRef(ref);
          const missing = (error: unknown) => {
            throw error instanceof DomainError && error.code === "NOT_FOUND" ? pageNotFound(ref) : error;
          };
          const current = await getPage(ctx.db, ctx.principal, id).catch(missing);
          const isPrivate = current.space.kind === "personal";
          const url = pageUrl(ctx, id);
          const base = { page: { id, title: current.title, url }, index, text, done };
          const task = { index, text: text.replace(/\s+/g, " ").trim(), done };
          const item = tasksOf(current.content)[index];
          const already = item?.text === task.text && item.done === done;
          if (!already && ((await needsReview(ctx, current.space)) || (await isSkillPage(ctx.db, id)))) {
            const proposal = await proposeChange(
              ctx.db,
              ctx.principal,
              { kind: "page.edit", payload: { pageId: id, baseVersion: current.version, task } },
              ctx.meta,
            );
            const waiting = awaiting(
              ctx,
              `Proposed to ${done ? "tick" : "reopen"} "${task.text}" on "${current.title}".`,
              proposal.id,
            );
            return {
              text: waiting.text,
              structured: {
                status: "awaiting_approval" as const,
                ...base,
                version: current.version,
                proposal: waiting.proposal,
              },
              target: { type: "proposal", id: proposal.id, label: proposal.title },
              metadata: { proposal: true },
            };
          }
          const { version } = already
            ? current
            : await setTaskDone(ctx.db, ctx.principal, { pageId: id, ...task }, ctx.meta).catch(missing);
          return {
            text: `${done ? "Ticked" : "Reopened"} "${task.text}" on "${current.title}".\nurl: ${url}`,
            structured: { status: "done" as const, ...base, version, proposal: null },
            target: { type: "page", id, label: current.title },
            private: isPrivate,
          };
        },
      ),
  );
}
