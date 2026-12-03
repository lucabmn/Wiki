import { invalid } from "@octavo/core/errors";
import { forget, getMemorySettings, listMemories, remember, setMemorySettings } from "@octavo/core/memory";
import { createPage, movePage, pageTree } from "@octavo/core/pages";
import { ensurePersonalSpace, getSpace } from "@octavo/core/spaces";
import { z } from "zod";
import { authedProcedure, contentWriteProcedure, sessionProcedure } from "../procedures.ts";
import {
  IdSchema,
  PageRecordSchema,
  PageSummarySchema,
  PageWriteSchema,
  QueryBooleanSchema,
  SpaceSchema,
  TiptapNodeSchema,
} from "../schemas.ts";

const tags = ["Private notes"];

const MemorySchema = z.object({
  id: z.string(),
  title: z.string(),
  firstLine: z.string(),
  excerpt: z.string(),
  createdAt: z.date(),
  updatedAt: z.date(),
  createdVia: z.string().nullable(),
  updatedVia: z.string().nullable(),
});

const MemorySettingsSchema = z.object({
  /** The person's own switch. */
  aiMemoryEnabled: z.boolean(),
  /** Set by workspace admins; when off, AI clients cannot write memory whatever the personal switch says. */
  workspaceAiMemoryEnabled: z.boolean(),
});

/**
 * The caller's private space: notes and AI memory that only they can see. Requires a browser session or a
 * credential with the `notes` scope; for everyone else the private space does not exist.
 */
export const notesRouter = {
  space: authedProcedure
    .route({
      method: "GET",
      path: "/notes/space",
      summary: "Your private space (created on first use)",
      tags,
    })
    .output(SpaceSchema)
    .handler(({ context }) => ensurePersonalSpace(context.db, context.principal)),

  tree: authedProcedure
    .route({ method: "GET", path: "/notes/pages", summary: "Page tree of your private space", tags })
    .input(z.object({ memories: QueryBooleanSchema.default(true) }).optional())
    .output(z.array(PageSummarySchema))
    .handler(async ({ context, input }) => {
      const personal = await ensurePersonalSpace(context.db, context.principal);
      return pageTree(context.db, context.principal, personal.id, { memories: input?.memories ?? true });
    }),

  create: contentWriteProcedure
    .route({ method: "POST", path: "/notes", summary: "Create a private note", tags })
    .input(
      z
        .object({
          title: z.string().max(200).optional(),
          markdown: z.string().max(500_000).optional(),
          content: TiptapNodeSchema.optional(),
          parentId: IdSchema.nullable().optional(),
          afterId: IdSchema.nullable().optional(),
        })
        .optional(),
    )
    .output(PageWriteSchema)
    .handler(async ({ context, input }) => {
      const personal = await ensurePersonalSpace(context.db, context.principal);
      return createPage(context.db, context.principal, { ...input, spaceId: personal.id }, context.meta);
    }),

  publish: contentWriteProcedure
    .route({
      method: "POST",
      path: "/notes/{id}/publish",
      summary: "Move a private note (with its sub-pages) into a shared space",
      description:
        "The pages become ordinary wiki pages: they are no longer memory, their private version history and " +
        "comments are deleted, and search re-indexes them. Shared pages can never be moved into a private space.",
      tags,
    })
    .input(
      z.object({
        id: IdSchema,
        spaceId: IdSchema,
        parentId: IdSchema.nullable().default(null),
        afterId: IdSchema.nullable().optional(),
      }),
    )
    .output(PageRecordSchema.optional())
    .handler(async ({ context, input: { id, ...target } }) => {
      const destination = await getSpace(context.db, context.principal, { id: target.spaceId });
      if (destination.kind === "personal") throw invalid("Choose a shared space to publish to.");
      return movePage(context.db, context.principal, id, target, context.meta);
    }),

  memories: authedProcedure
    .route({
      method: "GET",
      path: "/memories",
      summary: "Your AI memory entries",
      description: "`q` filters by words in title or content; `via` by the client that last wrote it.",
      tags,
    })
    .input(
      z
        .object({
          q: z.string().trim().max(200).optional(),
          sort: z.enum(["updated", "created", "title"]).default("updated"),
          via: z.string().trim().max(100).optional(),
          limit: z.coerce.number().int().min(1).max(200).default(50),
          offset: z.coerce.number().int().min(0).default(0),
        })
        .optional(),
    )
    .output(z.object({ items: z.array(MemorySchema), total: z.number() }))
    .handler(({ context, input }) => listMemories(context.db, context.principal, input ?? {})),

  remember: contentWriteProcedure
    .route({
      method: "POST",
      path: "/memories",
      summary: "Store a memory, or update one by id",
      description:
        "Without `id`, a memory with the same title is extended instead of duplicated. For AI clients this " +
        "needs the `notes` scope and AI memory switched on for the workspace and the person.",
      tags,
    })
    .input(
      z.object({
        title: z.string().trim().min(1).max(200),
        markdown: z.string().max(100_000),
        id: IdSchema.optional(),
      }),
    )
    .output(z.object({ outcome: z.enum(["created", "updated", "merged"]), page: PageWriteSchema }))
    .handler(async ({ context, input }) => {
      const result = await remember(context.db, context.principal, input, context.meta);
      return { outcome: result.outcome, page: result.page };
    }),

  forget: contentWriteProcedure
    .route({
      method: "DELETE",
      path: "/memories/{id}",
      summary: "Move a memory to the trash",
      tags,
    })
    .input(z.object({ id: IdSchema }))
    .output(z.object({ ok: z.literal(true) }))
    .handler(async ({ context, input }) => {
      await forget(context.db, context.principal, input.id, context.meta);
      return { ok: true as const };
    }),

  settings: authedProcedure
    .route({ method: "GET", path: "/me/memory", summary: "Your AI memory switch", tags })
    .output(MemorySettingsSchema)
    .handler(({ context }) => getMemorySettings(context.db, context.principal)),

  updateSettings: sessionProcedure
    .route({ method: "PATCH", path: "/me/memory", summary: "Turn AI memory on or off for yourself", tags })
    .input(z.object({ aiMemoryEnabled: z.boolean() }))
    .output(MemorySettingsSchema)
    .handler(({ context, input }) => setMemorySettings(context.db, context.principal, input, context.meta)),
};
