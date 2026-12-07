import {
  COMMENT_MAX_LENGTH,
  createComment,
  deleteComment,
  listComments,
  setCommentResolved,
  updateComment,
} from "@octavo/core/comments";
import { z } from "zod";
import { privateAccess } from "../private-access.ts";
import { authedProcedure, writeProcedure } from "../procedures.ts";
import { IdSchema } from "../schemas.ts";

const BodySchema = z.string().trim().min(1).max(COMMENT_MAX_LENGTH);

const CommentRecordSchema = z.object({
  id: z.string(),
  pageId: z.string(),
  parentId: z.string().nullable(),
  body: z.string(),
  resolvedAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

const CommentSchema = CommentRecordSchema.extend({
  author: z.object({ id: z.string(), name: z.string(), image: z.string().nullable() }).nullable(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
});

export const commentRouter = {
  list: authedProcedure
    .route({
      method: "GET",
      path: "/pages/{pageId}/comments",
      summary: "Comments on a page",
      tags: ["Comments"],
    })
    .input(z.object({ pageId: IdSchema }))
    .use(
      privateAccess({
        action: "ai.fetch",
        target: (input) => ({ page: input.pageId }),
        metadata: () => ({ privateCount: 1 }),
      }),
    )
    .output(
      z.object({
        comments: z.array(CommentSchema),
        canComment: z.boolean(),
        canModerate: z.boolean(),
        canEditPage: z.boolean(),
      }),
    )
    .handler(({ context, input }) => listComments(context.db, context.principal, input.pageId)),

  create: writeProcedure
    .route({
      method: "POST",
      path: "/pages/{pageId}/comments",
      summary: "Comment or reply",
      tags: ["Comments"],
    })
    .input(z.object({ pageId: IdSchema, body: BodySchema, parentId: IdSchema.nullable().optional() }))
    .use(privateAccess({ action: "ai.page_update", target: (input) => ({ page: input.pageId }) }))
    .output(CommentRecordSchema)
    .handler(({ context, input }) => createComment(context.db, context.principal, input, context.meta)),

  update: writeProcedure
    .route({ method: "PATCH", path: "/comments/{id}", summary: "Edit your comment", tags: ["Comments"] })
    .input(z.object({ id: IdSchema, body: BodySchema }))
    .use(privateAccess({ action: "ai.page_update", target: (input) => ({ comment: input.id }) }))
    .output(CommentRecordSchema.optional())
    .handler(({ context, input }) =>
      updateComment(context.db, context.principal, input.id, { body: input.body }, context.meta),
    ),

  delete: writeProcedure
    .route({ method: "DELETE", path: "/comments/{id}", summary: "Delete a comment", tags: ["Comments"] })
    .input(z.object({ id: IdSchema }))
    .use(privateAccess({ action: "ai.page_update", target: (input) => ({ comment: input.id }) }))
    .handler(({ context, input }) => deleteComment(context.db, context.principal, input.id, context.meta)),

  setResolved: writeProcedure
    .route({
      method: "PUT",
      path: "/comments/{id}/resolved",
      summary: "Resolve or reopen a thread",
      tags: ["Comments"],
    })
    .input(z.object({ id: IdSchema, resolved: z.boolean() }))
    .use(privateAccess({ action: "ai.page_update", target: (input) => ({ comment: input.id }) }))
    .output(CommentRecordSchema.optional())
    .handler(({ context, input }) =>
      setCommentResolved(context.db, context.principal, input.id, input.resolved, context.meta),
    ),
};
