import {
  countUnreadNotices,
  dismissNotice,
  listNotices,
  markNoticesRead,
  NOTICE_KINDS,
} from "@octavo/core/notices";
import { z } from "zod";
import { sessionProcedure } from "../procedures.ts";
import { IdSchema, QueryBooleanSchema } from "../schemas.ts";

const tags = ["Inbox"];

const NoticeSchema = z.object({
  id: z.string(),
  /** `memory.activity`: an AI client stored or changed memory (one notice per client and day). */
  kind: z.enum(NOTICE_KINDS),
  /** e.g. "Claude remembered 3 things"; never content. */
  title: z.string(),
  count: z.number(),
  /** `memory.activity`: `{ client, day, created?, updated?, forgotten? }`. */
  data: z.record(z.string(), z.unknown()),
  /** App path to open, e.g. `/memory?via=Claude&since=2026-12-07`. */
  link: z.string(),
  readAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

/** Notices for the person in their Inbox (next to AI proposals). Only in the app, only their own. */
export const inboxRouter = {
  notices: sessionProcedure
    .route({ method: "GET", path: "/inbox/notices", summary: "Your Inbox notices", tags })
    .input(
      z
        .object({
          limit: z.coerce.number().int().min(1).max(200).default(50),
          /** `nextBefore` of the previous page. */
          before: z.coerce.date().optional(),
          unread: QueryBooleanSchema.optional(),
        })
        .optional(),
    )
    .output(z.object({ items: z.array(NoticeSchema), nextBefore: z.date().nullable() }))
    .handler(({ context, input }) => listNotices(context.db, context.principal, input)),

  unreadCount: sessionProcedure
    .route({ method: "GET", path: "/inbox/notices/unread", summary: "Unread Inbox notices", tags })
    .output(z.object({ count: z.number() }))
    .handler(async ({ context }) => ({ count: await countUnreadNotices(context.db, context.principal) })),

  markRead: sessionProcedure
    .route({
      method: "POST",
      path: "/inbox/notices/read",
      summary: "Mark one notice (with id) or all as read",
      tags,
    })
    .input(z.object({ id: IdSchema.optional() }).optional())
    .output(z.object({ updated: z.number() }))
    .handler(({ context, input }) => markNoticesRead(context.db, context.principal, input?.id)),

  dismiss: sessionProcedure
    .route({ method: "DELETE", path: "/inbox/notices/{id}", summary: "Remove a notice", tags })
    .input(z.object({ id: IdSchema }))
    .output(z.object({ ok: z.literal(true) }))
    .handler(async ({ context, input }) => {
      await dismissNotice(context.db, context.principal, input.id);
      return { ok: true as const };
    }),
};
