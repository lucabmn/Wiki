import { CHANGE_TYPES, latestCursor, listChanges } from "@octavo/core/changes";
import { z } from "zod";
import { authedProcedure } from "../procedures.ts";

const tags = ["Change feed"];
const ChangeTypeSchema = z.enum(CHANGE_TYPES);

const EventSchema = z.object({
  /** Also the cursor of this event. */
  id: z.string(),
  type: ChangeTypeSchema,
  occurredAt: z.date(),
  spaceId: z.string(),
  pageId: z.string().nullable(),
  /** Fetch title and content here with your own credentials. */
  pageUrl: z.string().nullable(),
  actor: z.object({ type: z.string(), label: z.string() }),
});

// The feed an AI platform polls to keep its own index fresh (webhooks push the same events).
export const eventsRouter = {
  list: authedProcedure
    .route({
      method: "GET",
      path: "/events",
      summary: "Changes in the shared wiki, oldest first, after a cursor",
      description:
        "Ids and types only. Page events appear for spaces you can read; space events (access changes included) for the whole workspace. Pass the returned `cursor` as `after` next time. Events are kept 90 days.",
      tags,
    })
    .input(
      z
        .object({
          after: z.string().regex(/^\d+$/).optional(),
          limit: z.coerce.number().int().min(1).max(500).default(100),
          /** Comma-separated, e.g. `page.updated,page.deleted`. */
          types: z
            .string()
            .transform((v) =>
              v
                .split(",")
                .map((t) => t.trim())
                .filter(Boolean),
            )
            .pipe(z.array(ChangeTypeSchema))
            .optional(),
        })
        .optional(),
    )
    .output(z.object({ events: z.array(EventSchema), cursor: z.string(), hasMore: z.boolean() }))
    .handler(({ context, input }) =>
      listChanges(context.db, context.principal, {
        after: input?.after,
        limit: input?.limit,
        types: input?.types,
      }),
    ),

  latest: authedProcedure
    .route({
      method: "GET",
      path: "/events/latest",
      summary: "The current cursor, to follow only new changes",
      tags,
    })
    .output(z.object({ cursor: z.string() }))
    .handler(async ({ context }) => ({ cursor: await latestCursor(context.db, context.principal) })),
};
