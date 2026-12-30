import { listPageReaders } from "@octavo/core/people";
import { addOwnTask, countOpenTasks, listTasks, setTaskDone } from "@octavo/core/tasks";
import { z } from "zod";
import { countPrivate, privateAccess } from "../private-access.ts";
import { authedProcedure, contentWriteProcedure, sessionProcedure } from "../procedures.ts";
import { IdSchema, QueryBooleanSchema, SpaceColorSchema } from "../schemas.ts";

const tags = ["Tasks"];

const PersonSchema = z.object({ id: z.string(), name: z.string(), image: z.string().nullable() });

const TaskSchema = z.object({
  pageId: z.string(),
  /** Position among all checklist items of the page. */
  index: z.number(),
  text: z.string(),
  done: z.boolean(),
  /** Calendar day, `2027-01-15`. */
  dueOn: z.string().nullable(),
  assignee: PersonSchema.nullable(),
  pageTitle: z.string(),
  pageIcon: z.string().nullable(),
  space: z.object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    icon: z.string(),
    color: SpaceColorSchema,
  }),
  isPrivate: z.boolean(),
  /** Whether you may tick it. */
  canTick: z.boolean(),
});

/** Checklist items that name a person or a day, on pages the caller can read. */
export const tasksRouter = {
  list: authedProcedure
    .route({
      method: "GET",
      path: "/tasks",
      summary: "Tasks",
      description:
        "Checklist items that name a person or a day, on pages you can read. `scope=mine` (default): given to " +
        "you, and dated items of your private notes; `scope=all`: everyone's, or one person's with `assigneeId`. " +
        "Open tasks come by due day, done ones by latest change.",
      tags,
    })
    .input(
      z
        .object({
          scope: z.enum(["mine", "all"]).default("mine"),
          assigneeId: IdSchema.optional(),
          done: QueryBooleanSchema.default(false),
          limit: z.coerce.number().int().min(1).max(200).default(100),
        })
        .optional(),
    )
    .use(
      privateAccess({
        action: "ai.list_tasks",
        privateCount: countPrivate,
        metadata: (_input, output) => ({ resultCount: Array.isArray(output) ? output.length : 0 }),
      }),
    )
    .output(z.array(TaskSchema))
    .handler(({ context, input }) => listTasks(context.db, context.principal, input)),

  count: authedProcedure
    .route({ method: "GET", path: "/tasks/count", summary: "How many open tasks you have", tags })
    .output(z.object({ open: z.number() }))
    .handler(async ({ context }) => ({ open: await countOpenTasks(context.db, context.principal) })),

  /** From the app only; assistants write private notes with their own tools. */
  addOwn: sessionProcedure
    .input(
      z.object({
        text: z.string().trim().min(1).max(500),
        due: z.object({ day: z.iso.date(), label: z.string().trim().min(1).max(40) }).nullable(),
        noteTitle: z.string().trim().min(1).max(100),
      }),
    )
    .output(z.object({ pageId: z.string() }))
    .handler(({ context, input }) => addOwnTask(context.db, context.principal, input)),

  setDone: contentWriteProcedure
    .route({
      method: "PUT",
      path: "/pages/{pageId}/tasks/{index}",
      summary: "Tick a checklist item, or open it again",
      description:
        "Works for every checklist item of a page. `index` counts all checklist items of the page from 0, `text` " +
        "is the item's text without person and date, both as `GET /tasks` returns them. When the page has " +
        "another item there by now, nothing changes and the answer is 409.",
      tags,
    })
    .input(
      z.object({
        pageId: IdSchema,
        index: z.coerce.number().int().min(0).max(100_000),
        text: z.string().max(100_000),
        done: z.boolean(),
      }),
    )
    .use(privateAccess({ action: "ai.complete_task", target: (input) => ({ page: input.pageId }) }))
    .output(z.object({ pageId: z.string(), index: z.number(), done: z.boolean(), version: z.number() }))
    .handler(({ context, input }) => setTaskDone(context.db, context.principal, input, context.meta)),

  people: authedProcedure
    .route({
      method: "GET",
      path: "/pages/{pageId}/people",
      summary: "People who can read a page",
      description:
        "Whom you can mention on the page or give a task: `[@Name](/people/<id>)` in Markdown. `q` filters by name.",
      tags,
    })
    .input(
      z.object({
        pageId: IdSchema,
        q: z.string().trim().max(100).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
      }),
    )
    .use(privateAccess({ action: "ai.fetch", target: (input) => ({ page: input.pageId }) }))
    .output(z.array(PersonSchema))
    .handler(({ context, input }) => listPageReaders(context.db, context.principal, input)),
};
