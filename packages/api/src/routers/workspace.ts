import { getWorkspace, updateWorkspace } from "@octavo/core/workspace";
import { z } from "zod";
import { adminProcedure, authedProcedure } from "../procedures.ts";
import { WorkspaceRoleSchema } from "../schemas.ts";

const WorkspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  logo: z.string().nullable(),
  role: WorkspaceRoleSchema,
  aiAccessEnabled: z.boolean(),
  aiWriteEnabled: z.boolean(),
  /** AI clients may keep memory in people's private spaces (each person can still turn it off). */
  aiMemoryEnabled: z.boolean(),
});

export const workspaceRouter = {
  get: authedProcedure
    .route({ method: "GET", path: "/workspace", summary: "Current workspace", tags: ["Workspace"] })
    .output(WorkspaceSchema)
    .handler(({ context }) => getWorkspace(context.db, context.principal)),

  update: adminProcedure
    .route({ method: "PATCH", path: "/workspace", summary: "Update workspace settings", tags: ["Workspace"] })
    .input(
      z.object({
        name: z.string().trim().min(1).max(80).optional(),
        slug: z.string().trim().min(1).max(80).optional(),
        aiAccessEnabled: z.boolean().optional(),
        aiWriteEnabled: z.boolean().optional(),
        aiMemoryEnabled: z.boolean().optional(),
      }),
    )
    .output(WorkspaceSchema)
    .handler(({ context, input }) => updateWorkspace(context.db, context.principal, input, context.meta)),
};
