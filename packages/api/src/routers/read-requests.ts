import {
  askToRead,
  confirmRead,
  MAX_ASKED_SUBJECTS,
  myOpenReadRequests,
  pageReadState,
  readRequestPeople,
  remindToRead,
  removeReadRequest,
  renewReadRequest,
} from "@octavo/core/read-requests";
import { z } from "zod";
import { authedProcedure, sessionProcedure, writeProcedure } from "../procedures.ts";
import { IdSchema, SpaceColorSchema, SubjectRefSchema } from "../schemas.ts";

const tags = ["Read confirmations"];
const PageId = z.object({ pageId: IdSchema });
const DaySchema = z.iso.date();

const ProgressSchema = z.object({
  version: z.number().int(),
  dueOn: z.string().nullable(),
  confirmed: z.number().int(),
  /** People asked who can still read the page, and those who confirmed. */
  total: z.number().int(),
  changedSince: z.boolean(),
  remindFrom: z.date(),
});

const StateSchema = z.object({
  canAsk: z.boolean(),
  mine: z
    .object({
      version: z.number().int(),
      dueOn: z.string().nullable(),
      requestedByName: z.string().nullable(),
      confirmedAt: z.date().nullable(),
    })
    .nullable(),
  /** Only for people who may edit the page. */
  progress: ProgressSchema.nullable(),
});

const PersonSchema = z.object({
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  image: z.string().nullable(),
  confirmedAt: z.date().nullable(),
  /** Confirmed an older version and is asked again. */
  confirmedBefore: z.date().nullable(),
  canRead: z.boolean(),
});

export const readRequestsRouter = {
  page: authedProcedure
    .route({
      method: "GET",
      path: "/pages/{pageId}/read-request",
      summary: "Whether you are asked to confirm a page, and the progress if you may edit it",
      tags,
    })
    .input(PageId)
    .output(StateSchema)
    .handler(({ context, input }) => pageReadState(context.db, context.principal, input.pageId)),

  people: authedProcedure
    .route({
      method: "GET",
      path: "/pages/{pageId}/read-request/people",
      summary: "Who confirmed a page and who has not yet (needs edit rights on the page)",
      tags,
    })
    .input(PageId)
    .output(ProgressSchema.extend({ people: z.array(PersonSchema) }))
    .handler(({ context, input }) => readRequestPeople(context.db, context.principal, input.pageId)),

  ask: writeProcedure
    .route({
      method: "POST",
      path: "/pages/{pageId}/read-request",
      summary: "Ask people to confirm that they read a page, or add people",
      description:
        "Groups are resolved to their current members. You are left out of groups and `everyone` unless you name " +
        "yourself. People who cannot open the page are not asked; they are returned in `cannotRead`.",
      tags,
    })
    .input(
      PageId.extend({
        subjects: z.array(SubjectRefSchema).max(MAX_ASKED_SUBJECTS).default([]),
        everyone: z.boolean().optional(),
        dueOn: DaySchema.nullable().optional(),
      }),
    )
    .output(
      z.object({
        asked: z.number().int(),
        cannotRead: z.array(z.object({ userId: z.string(), name: z.string() })),
      }),
    )
    .handler(({ context, input: { pageId, ...rest } }) =>
      askToRead(context.db, context.principal, pageId, rest, context.meta),
    ),

  renew: writeProcedure
    .route({
      method: "POST",
      path: "/pages/{pageId}/read-request/renew",
      summary: "Have everyone confirm again after the page changed",
      tags,
    })
    .input(PageId.extend({ dueOn: DaySchema.nullable().optional() }))
    .output(z.object({ asked: z.number().int() }))
    .handler(({ context, input: { pageId, ...rest } }) =>
      renewReadRequest(context.db, context.principal, pageId, rest, context.meta),
    ),

  remind: writeProcedure
    .route({
      method: "POST",
      path: "/pages/{pageId}/read-request/remind",
      summary: "Remind people who have not confirmed yet (at most once a day)",
      tags,
    })
    .input(PageId)
    .output(z.object({ reminded: z.number().int() }))
    .handler(({ context, input }) => remindToRead(context.db, context.principal, input.pageId, context.meta)),

  remove: writeProcedure
    .route({
      method: "DELETE",
      path: "/pages/{pageId}/read-request",
      summary: "End a request and delete its confirmations (the audit log keeps them)",
      tags,
    })
    .input(PageId)
    .output(z.object({ ok: z.literal(true) }))
    .handler(async ({ context, input }) => {
      await removeReadRequest(context.db, context.principal, input.pageId, context.meta);
      return { ok: true as const };
    }),

  confirm: sessionProcedure
    .route({
      method: "POST",
      path: "/pages/{pageId}/read-request/confirm",
      summary: "Confirm for yourself that you read a page (browser only)",
      tags,
    })
    .input(PageId.extend({ version: z.number().int().positive() }))
    .output(z.object({ confirmedAt: z.date() }))
    .handler(({ context, input: { pageId, version } }) =>
      confirmRead(context.db, context.principal, pageId, { version }, context.meta),
    ),

  mine: authedProcedure
    .route({
      method: "GET",
      path: "/read-requests",
      summary: "Pages you still have to confirm, the most urgent first",
      tags,
    })
    .input(z.object({ limit: z.coerce.number().int().min(1).max(50).default(5) }).optional())
    .output(
      z.object({
        items: z.array(
          z.object({
            pageId: z.string(),
            title: z.string(),
            icon: z.string().nullable(),
            spaceName: z.string(),
            spaceIcon: z.string(),
            spaceColor: SpaceColorSchema,
            dueOn: z.string().nullable(),
            requestedByName: z.string().nullable(),
            requestedAt: z.date(),
          }),
        ),
        total: z.number().int(),
      }),
    )
    .handler(({ context, input }) => myOpenReadRequests(context.db, context.principal, input?.limit)),
};
