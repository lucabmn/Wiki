import { previewRetentionCap } from "@octavo/core/memory-privacy";
import { createAnotherWorkspace, getWorkspace, updateWorkspace } from "@octavo/core/workspace";
import { AI_MEMORY_DEFAULTS } from "@octavo/db/schema";
import { z } from "zod";
import { adminProcedure, authedProcedure, sessionProcedure } from "../procedures.ts";
import { WorkspaceRoleSchema } from "../schemas.ts";

const WorkspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  logo: z.string().nullable(),
  role: WorkspaceRoleSchema,
  /** The caller may open a further workspace (always false for API keys and AI clients). */
  canCreateWorkspace: z.boolean(),
  aiAccessEnabled: z.boolean(),
  aiWriteEnabled: z.boolean(),
  /** AI changes to shared pages wait in the Inbox for approval. */
  aiWriteReview: z.boolean(),
  /** AI clients may keep memory in people's private spaces (each person can still turn it off). */
  aiMemoryEnabled: z.boolean(),
  /** Memory for people who have not chosen yet: "ask" keeps it off until they turn it on. */
  aiMemoryDefault: z.enum(AI_MEMORY_DEFAULTS),
  /** Memory entries neither changed nor read by AI for this many months are deleted for everyone; null: no cap. */
  memoryRetentionMaxMonths: z.number().int().nullable(),
  /** Editors may share single pages by a public read-only link. */
  publicLinksEnabled: z.boolean(),
});

export const workspaceRouter = {
  get: authedProcedure
    .route({ method: "GET", path: "/workspace", summary: "Current workspace", tags: ["Workspace"] })
    .output(WorkspaceSchema)
    .handler(({ context }) => getWorkspace(context.db, context.principal)),

  create: sessionProcedure
    .route({
      method: "POST",
      path: "/workspaces",
      summary: "Create another workspace",
      description: "Browser sessions only. The caller becomes its owner; the session stays in its workspace.",
      tags: ["Workspace"],
    })
    .input(z.object({ name: z.string().trim().min(1).max(80) }))
    .output(z.object({ id: z.string(), name: z.string(), slug: z.string() }))
    .handler(({ context, input }) =>
      createAnotherWorkspace(context.db, context.principal, input, context.meta),
    ),

  update: adminProcedure
    .route({ method: "PATCH", path: "/workspace", summary: "Update workspace settings", tags: ["Workspace"] })
    .input(
      z.object({
        name: z.string().trim().min(1).max(80).optional(),
        slug: z.string().trim().min(1).max(80).optional(),
        aiAccessEnabled: z.boolean().optional(),
        aiWriteEnabled: z.boolean().optional(),
        aiWriteReview: z.boolean().optional(),
        aiMemoryEnabled: z.boolean().optional(),
        aiMemoryDefault: z.enum(AI_MEMORY_DEFAULTS).optional(),
        memoryRetentionMaxMonths: z.number().int().positive().nullable().optional(),
        publicLinksEnabled: z.boolean().optional(),
      }),
    )
    .output(WorkspaceSchema)
    .handler(({ context, input }) => updateWorkspace(context.db, context.principal, input, context.meta)),

  retentionCapPreview: adminProcedure
    .route({
      method: "GET",
      path: "/workspace/memory-retention-preview",
      summary: "What a memory retention cap would delete",
      description:
        "Changes nothing. How many people and memory entries the cap would make due right away (not counting " +
        "entries already due), and the earliest day those are deleted for good; until then people can restore " +
        "them from the trash. Numbers only. Saving the cap sends each affected person one Inbox notice.",
      tags: ["Workspace"],
    })
    .input(z.object({ memoryRetentionMaxMonths: z.coerce.number().int().positive() }))
    .output(z.object({ people: z.number(), entries: z.number(), deleteOn: z.string() }))
    .handler(({ context, input }) => previewRetentionCap(context.db, context.principal, input)),
};
