import {
  createGroup,
  deleteGroup,
  getGroup,
  listGroupMembers,
  listGroups,
  setGroupMember,
  updateGroup,
} from "@octavo/core/groups";
import { z } from "zod";
import { adminProcedure, sessionProcedure } from "../procedures.ts";
import { IdSchema } from "../schemas.ts";

const GroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  /** "octavo" for groups managed here; a directory sync sets its own. */
  source: z.string(),
  externalId: z.string().nullable(),
  memberCount: z.number(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

const MemberSchema = z.object({
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  image: z.string().nullable(),
});

const tags = ["Groups"];

// Every member may list groups (to share a space or page with one); owners and admins change them.
export const groupsRouter = {
  list: sessionProcedure
    .route({ method: "GET", path: "/groups", summary: "Groups of this workspace", tags })
    .output(z.array(GroupSchema))
    .handler(({ context }) => listGroups(context.db, context.principal)),

  get: sessionProcedure
    .route({ method: "GET", path: "/groups/{id}", summary: "One group", tags })
    .input(z.object({ id: IdSchema }))
    .output(GroupSchema)
    .handler(({ context, input }) => getGroup(context.db, context.principal, input.id)),

  create: adminProcedure
    .route({ method: "POST", path: "/groups", summary: "Create a group (owners and admins)", tags })
    .input(
      z.object({
        name: z.string().trim().min(1).max(80),
        description: z.string().max(500).optional(),
        memberIds: z.array(IdSchema).max(500).optional(),
      }),
    )
    .output(GroupSchema)
    .handler(({ context, input }) => createGroup(context.db, context.principal, input, context.meta)),

  update: adminProcedure
    .route({ method: "PATCH", path: "/groups/{id}", summary: "Rename or describe a group", tags })
    .input(
      z.object({
        id: IdSchema,
        name: z.string().trim().min(1).max(80).optional(),
        description: z.string().max(500).optional(),
      }),
    )
    .output(GroupSchema)
    .handler(({ context, input: { id, ...rest } }) =>
      updateGroup(context.db, context.principal, id, rest, context.meta),
    ),

  delete: adminProcedure
    .route({
      method: "DELETE",
      path: "/groups/{id}",
      summary: "Delete a group with its grants (refused while it alone opens a restricted page)",
      tags,
    })
    .input(z.object({ id: IdSchema }))
    .output(z.object({ ok: z.literal(true) }))
    .handler(async ({ context, input }) => {
      await deleteGroup(context.db, context.principal, input.id, context.meta);
      return { ok: true as const };
    }),

  members: sessionProcedure
    .route({ method: "GET", path: "/groups/{id}/members", summary: "Members of a group", tags })
    .input(z.object({ id: IdSchema }))
    .output(z.array(MemberSchema))
    .handler(({ context, input }) => listGroupMembers(context.db, context.principal, input.id)),

  addMember: adminProcedure
    .route({ method: "PUT", path: "/groups/{id}/members/{userId}", summary: "Add a person to a group", tags })
    .input(z.object({ id: IdSchema, userId: IdSchema }))
    .output(GroupSchema)
    .handler(({ context, input }) =>
      setGroupMember(
        context.db,
        context.principal,
        input.id,
        { userId: input.userId, member: true },
        context.meta,
      ),
    ),

  removeMember: adminProcedure
    .route({
      method: "DELETE",
      path: "/groups/{id}/members/{userId}",
      summary: "Remove a person from a group",
      tags,
    })
    .input(z.object({ id: IdSchema, userId: IdSchema }))
    .output(GroupSchema)
    .handler(({ context, input }) =>
      setGroupMember(
        context.db,
        context.principal,
        input.id,
        { userId: input.userId, member: false },
        context.meta,
      ),
    ),
};
