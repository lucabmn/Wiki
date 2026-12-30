import { EDIT_MODES } from "@octavo/core/page-edit";
import {
  countPending,
  decideProposal,
  getProposal,
  listProposals,
  proposeChange,
} from "@octavo/core/proposals";
import { z } from "zod";
import { authedProcedure, sessionProcedure, writeProcedure } from "../procedures.ts";
import { IdSchema } from "../schemas.ts";

const StatusSchema = z.enum(["pending", "approved", "rejected", "applied", "failed"]);
const SourceTypeSchema = z.enum(["oauth", "api_key", "other"]);
const Json = z.record(z.string(), z.unknown());

const ProposalItemSchema = z.object({
  id: z.string(),
  /** `page.create`, `page.edit`, `mail.draft`, `connector.action`, … */
  kind: z.string(),
  title: z.string(),
  summary: z.string(),
  status: StatusSchema,
  sourceType: SourceTypeSchema,
  sourceId: z.string().nullable(),
  /** e.g. the agent's name. */
  sourceLabel: z.string().nullable(),
  /** After applying, e.g. `{ pageId }`. */
  result: Json.nullable(),
  error: z.string().nullable(),
  createdAt: z.date(),
  decidedAt: z.date().nullable(),
});

const ProposalSchema = ProposalItemSchema.extend({
  payload: Json,
  /** Kind-specific: `page.create` `{ markdown, spaceName, parentTitle }`, `page.edit` `{ before, after, … }`. */
  preview: Json,
  decidedBy: z.string().nullable(),
  /** A pending page edit whose page changed since it was proposed; approving it would fail. */
  outdated: z.boolean(),
});

const DecideInput = z.object({
  id: IdSchema,
  /** Corrections merged over the payload before applying, e.g. `{ title }` or `{ markdown }`. */
  edits: z
    .record(z.string().max(40), z.unknown())
    .refine((v) => Object.keys(v).length <= 10, "Too many edits.")
    .optional(),
});

const Markdown = z.string().max(200_000);
const Summary = z.string().trim().max(2000).optional();

const ProposeInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("page.create"),
    spaceId: IdSchema,
    parentId: IdSchema.optional(),
    title: z.string().trim().min(1).max(200),
    markdown: Markdown,
    summary: Summary,
  }),
  z
    .object({
      kind: z.literal("page.edit"),
      pageId: IdSchema,
      /** The version you read; approving fails if the page changed since. Default: the current one. */
      baseVersion: z.number().int().min(1).optional(),
      title: z.string().trim().min(1).max(200).optional(),
      /** The whole new content, or `edit` for one section. */
      markdown: Markdown.optional(),
      edit: z
        .object({
          mode: z.enum(EDIT_MODES),
          markdown: Markdown,
          section: z.string().trim().max(300).optional(),
        })
        .optional(),
      /** One checklist item to tick or reopen, as `GET /tasks` returns it. */
      task: z
        .object({ index: z.number().int().min(0), text: z.string().max(100_000), done: z.boolean() })
        .optional(),
      summary: Summary,
    })
    .refine(
      (v) => [v.markdown, v.edit, v.task].filter((given) => given !== undefined).length === 1,
      "Give either markdown, edit or task.",
    ),
]);

export const proposalsRouter = {
  create: writeProcedure
    .route({
      method: "POST",
      path: "/proposals",
      summary: "Propose a page change for the connected person to approve",
      description:
        'For AI clients. The change waits in the person\'s Octavo Inbox; approving applies it with their rights. Required when the workspace has "AI changes need approval" on.',
      tags: ["Proposals"],
    })
    .input(ProposeInput)
    .output(ProposalItemSchema)
    .handler(async ({ context, input }) => {
      const { kind, summary, ...payload } = input;
      return proposeChange(context.db, context.principal, { kind, summary, payload }, context.meta);
    }),

  list: authedProcedure
    .route({
      method: "GET",
      path: "/proposals",
      summary: "Your proposals to approve, or decided ones",
      tags: ["Proposals"],
    })
    .input(
      z
        .object({
          status: z.enum(["pending", "done"]).default("pending"),
          limit: z.coerce.number().int().min(1).max(200).default(50),
        })
        .optional(),
    )
    .output(z.array(ProposalItemSchema))
    .handler(({ context, input }) =>
      listProposals(context.db, context.principal, {
        status: input?.status ?? "pending",
        limit: input?.limit ?? 50,
      }),
    ),

  count: authedProcedure
    .route({
      method: "GET",
      path: "/proposals/count",
      summary: "Number of proposals waiting for you",
      tags: ["Proposals"],
    })
    .output(z.object({ pending: z.number() }))
    .handler(async ({ context }) => ({ pending: await countPending(context.db, context.principal) })),

  get: authedProcedure
    .route({
      method: "GET",
      path: "/proposals/{id}",
      summary: "One proposal with its preview",
      tags: ["Proposals"],
    })
    .input(z.object({ id: IdSchema }))
    .output(ProposalSchema)
    .handler(({ context, input }) => getProposal(context.db, context.principal, input.id)),

  approve: sessionProcedure
    .route({
      method: "POST",
      path: "/proposals/{id}/approve",
      summary: "Approve and apply a proposal",
      tags: ["Proposals"],
    })
    .input(DecideInput)
    .output(ProposalItemSchema)
    .handler(({ context, input }) =>
      decideProposal(
        context.db,
        context.principal,
        input.id,
        { decision: "approve", ...(input.edits ? { edits: input.edits } : {}) },
        context.meta,
      ),
    ),

  reject: sessionProcedure
    .route({
      method: "POST",
      path: "/proposals/{id}/reject",
      summary: "Reject a proposal",
      tags: ["Proposals"],
    })
    .input(z.object({ id: IdSchema }))
    .output(ProposalItemSchema)
    .handler(({ context, input }) =>
      decideProposal(context.db, context.principal, input.id, { decision: "reject" }, context.meta),
    ),
};
