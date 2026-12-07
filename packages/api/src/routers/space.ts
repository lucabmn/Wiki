import { DomainError } from "@octavo/core/errors";
import {
  archiveSpace,
  createSpace,
  getSpace,
  getSpaceAccess,
  listSpaceMembers,
  listSpaces,
  setSpaceGrant,
  setSpaceMember,
  updateSpace,
} from "@octavo/core/spaces";
import { z } from "zod";
import { authedProcedure, sessionProcedure, writeProcedure } from "../procedures.ts";
import {
  AccessLevelSchema,
  DefaultAccessSchema,
  IdSchema,
  SpaceAiAccessSchema,
  SpaceColorSchema,
  SpaceRoleSchema,
  SpaceSchema,
  SubjectSchema,
  SubjectTypeSchema,
} from "../schemas.ts";

const SpaceInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  slug: z.string().trim().max(80).optional(),
  description: z.string().max(500).nullable().optional(),
  icon: z.string().max(64).optional(),
  color: SpaceColorSchema.optional(),
  /** What every workspace member may do (default `edit`); `none` keeps the space to its grants. */
  defaultAccess: DefaultAccessSchema.optional(),
  /** What AI clients may do here. Default: `off` without default access, otherwise `inherit`. */
  aiAccess: SpaceAiAccessSchema.optional(),
  /** First API version: `private` = `defaultAccess: none`, `workspace` = `edit`. */
  visibility: z.enum(["workspace", "private"]).optional(),
});

const SpaceAccessSchema = z.object({
  spaceId: z.string(),
  defaultAccess: DefaultAccessSchema,
  aiAccess: SpaceAiAccessSchema,
  grants: z.array(SubjectSchema.extend({ level: AccessLevelSchema, createdAt: z.date() })),
});

/** New level names, or the role names of the first API version. */
const LevelInputSchema = z.union([AccessLevelSchema, SpaceRoleSchema]);

const tags = ["Spaces"];

export const spaceRouter = {
  list: authedProcedure
    .route({ method: "GET", path: "/spaces", summary: "Spaces you can read", tags })
    .output(z.array(SpaceSchema))
    .handler(({ context }) => listSpaces(context.db, context.principal)),

  get: authedProcedure
    .route({ method: "GET", path: "/spaces/{idOrSlug}", summary: "One space by id or slug", tags })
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
    .route({ method: "POST", path: "/spaces", summary: "Create a space", tags })
    .input(SpaceInputSchema)
    .output(SpaceSchema)
    .handler(({ context, input }) => createSpace(context.db, context.principal, input, context.meta)),

  update: writeProcedure
    .route({ method: "PATCH", path: "/spaces/{id}", summary: "Update a space", tags })
    .input(SpaceInputSchema.partial().extend({ id: IdSchema }))
    .output(SpaceSchema)
    .handler(({ context, input: { id, ...rest } }) =>
      updateSpace(context.db, context.principal, id, rest, context.meta),
    ),

  archive: writeProcedure
    .route({ method: "POST", path: "/spaces/{id}/archive", summary: "Archive a space", tags })
    .input(z.object({ id: IdSchema }))
    .handler(({ context, input }) => archiveSpace(context.db, context.principal, input.id, context.meta)),

  access: sessionProcedure
    .route({
      method: "GET",
      path: "/spaces/{id}/access",
      summary: "Who has access: default access, AI access and grants (space managers)",
      tags,
    })
    .input(z.object({ id: IdSchema }))
    .output(SpaceAccessSchema)
    .handler(({ context, input }) => getSpaceAccess(context.db, context.principal, input.id)),

  updateAccess: sessionProcedure
    .route({
      method: "PATCH",
      path: "/spaces/{id}/access",
      summary: "Change default access or AI access (space managers)",
      tags,
    })
    .input(
      z.object({
        id: IdSchema,
        defaultAccess: DefaultAccessSchema.optional(),
        aiAccess: SpaceAiAccessSchema.optional(),
      }),
    )
    .output(SpaceAccessSchema)
    .handler(async ({ context, input: { id, ...rest } }) => {
      await updateSpace(context.db, context.principal, id, rest, context.meta);
      return getSpaceAccess(context.db, context.principal, id);
    }),

  setGrant: sessionProcedure
    .route({
      method: "PUT",
      path: "/spaces/{id}/grants/{subjectType}/{subjectId}",
      summary: "Give a person or group access to a space, or change it (space managers)",
      tags,
    })
    .input(
      z.object({
        id: IdSchema,
        subjectType: SubjectTypeSchema,
        subjectId: IdSchema,
        level: LevelInputSchema,
      }),
    )
    .output(SpaceAccessSchema)
    .handler(({ context, input }) =>
      setSpaceGrant(
        context.db,
        context.principal,
        input.id,
        { subjectType: input.subjectType, subjectId: input.subjectId, level: input.level },
        context.meta,
      ),
    ),

  removeGrant: sessionProcedure
    .route({
      method: "DELETE",
      path: "/spaces/{id}/grants/{subjectType}/{subjectId}",
      summary: "Remove a person's or group's grant (space managers)",
      tags,
    })
    .input(z.object({ id: IdSchema, subjectType: SubjectTypeSchema, subjectId: IdSchema }))
    .output(SpaceAccessSchema)
    .handler(({ context, input }) =>
      setSpaceGrant(
        context.db,
        context.principal,
        input.id,
        { subjectType: input.subjectType, subjectId: input.subjectId, level: null },
        context.meta,
      ),
    ),

  members: authedProcedure
    .route({
      method: "GET",
      path: "/spaces/{id}/members",
      summary: "People with a grant (first API version; see /spaces/{id}/access)",
      tags,
      deprecated: true,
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
          level: AccessLevelSchema,
        }),
      ),
    )
    .handler(({ context, input }) => listSpaceMembers(context.db, context.principal, input.id)),

  setMember: writeProcedure
    .route({
      method: "PUT",
      path: "/spaces/{id}/members/{userId}",
      summary: "Add, change or remove a person's grant (first API version; see /spaces/{id}/grants)",
      tags,
      deprecated: true,
    })
    .input(z.object({ id: IdSchema, userId: IdSchema, role: LevelInputSchema.nullable() }))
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
