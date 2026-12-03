import { DomainError } from "@octavo/core/errors";
import {
  archiveSpace,
  createSpace,
  getSpace,
  listSpaceMembers,
  listSpaces,
  setSpaceMember,
  updateSpace,
} from "@octavo/core/spaces";
import { z } from "zod";
import { authedProcedure, writeProcedure } from "../procedures.ts";
import { IdSchema, SpaceColorSchema, SpaceRoleSchema, SpaceSchema } from "../schemas.ts";

const SpaceInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  slug: z.string().trim().max(80).optional(),
  description: z.string().max(500).nullable().optional(),
  icon: z.string().max(64).optional(),
  color: SpaceColorSchema.optional(),
  visibility: z.enum(["workspace", "private"]).optional(),
});

export const spaceRouter = {
  list: authedProcedure
    .route({ method: "GET", path: "/spaces", summary: "Spaces you can read", tags: ["Spaces"] })
    .output(z.array(SpaceSchema))
    .handler(({ context }) => listSpaces(context.db, context.principal)),

  get: authedProcedure
    .route({
      method: "GET",
      path: "/spaces/{idOrSlug}",
      summary: "One space by id or slug",
      tags: ["Spaces"],
    })
    .input(z.object({ idOrSlug: z.string().min(1).max(80) }))
    .output(SpaceSchema)
    .handler(async ({ context, input }) => {
      try {
        return await getSpace(context.db, context.principal, { slug: input.idOrSlug });
      } catch (error) {
        if (error instanceof DomainError && error.code === "NOT_FOUND") {
          return getSpace(context.db, context.principal, { id: input.idOrSlug });
        }
        throw error;
      }
    }),

  create: writeProcedure
    .route({ method: "POST", path: "/spaces", summary: "Create a space", tags: ["Spaces"] })
    .input(SpaceInputSchema)
    .output(SpaceSchema)
    .handler(({ context, input }) => createSpace(context.db, context.principal, input, context.meta)),

  update: writeProcedure
    .route({ method: "PATCH", path: "/spaces/{id}", summary: "Update a space", tags: ["Spaces"] })
    .input(SpaceInputSchema.partial().extend({ id: IdSchema }))
    .output(SpaceSchema)
    .handler(({ context, input: { id, ...rest } }) =>
      updateSpace(context.db, context.principal, id, rest, context.meta),
    ),

  archive: writeProcedure
    .route({ method: "POST", path: "/spaces/{id}/archive", summary: "Archive a space", tags: ["Spaces"] })
    .input(z.object({ id: IdSchema }))
    .handler(({ context, input }) => archiveSpace(context.db, context.principal, input.id, context.meta)),

  members: authedProcedure
    .route({
      method: "GET",
      path: "/spaces/{id}/members",
      summary: "Explicit space members",
      tags: ["Spaces"],
    })
    .input(z.object({ id: IdSchema }))
    .output(
      z.array(
        z.object({
          userId: z.string(),
          name: z.string(),
          email: z.string(),
          image: z.string().nullable(),
          role: SpaceRoleSchema,
        }),
      ),
    )
    .handler(({ context, input }) => listSpaceMembers(context.db, context.principal, input.id)),

  setMember: writeProcedure
    .route({
      method: "PUT",
      path: "/spaces/{id}/members/{userId}",
      summary: "Add, change or remove a space member",
      tags: ["Spaces"],
    })
    .input(z.object({ id: IdSchema, userId: IdSchema, role: SpaceRoleSchema.nullable() }))
    .handler(({ context, input }) =>
      setSpaceMember(
        context.db,
        context.principal,
        input.id,
        { userId: input.userId, role: input.role },
        context.meta,
      ),
    ),
};
