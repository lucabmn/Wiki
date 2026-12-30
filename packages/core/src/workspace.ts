import { createWorkspace } from "@octavo/auth/workspace";
import type { Database } from "@octavo/db";
import { type AiMemoryDefault, member, organization, workspaceSettings } from "@octavo/db/schema";
import { env } from "@octavo/env";
import { and, count, eq, ne } from "drizzle-orm";
import { assert, canManageWorkspace } from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { conflict, invalid, notFound } from "./errors.ts";
import { MEMORY_RETENTION_MAX_MONTHS } from "./memory-options.ts";
import { notifyRetentionCap, retentionCapChanges } from "./memory-privacy.ts";
import { forgetWorkspacePolicy, type Principal } from "./principal.ts";
import { slugify } from "./slug.ts";

export async function getSettings(db: Database, organizationId: string) {
  const [row] = await db
    .select()
    .from(workspaceSettings)
    .where(eq(workspaceSettings.organizationId, organizationId))
    .limit(1);
  return (
    row ?? {
      organizationId,
      aiAccessEnabled: true,
      aiWriteEnabled: false,
      aiWriteReview: true,
      aiMemoryEnabled: true,
      aiMemoryDefault: "ask" as AiMemoryDefault,
      memoryRetentionMaxMonths: null as number | null,
      publicLinksEnabled: false,
    }
  );
}

export async function getWorkspace(db: Database, principal: Principal) {
  const [org] = await db
    .select()
    .from(organization)
    .where(eq(organization.id, principal.organizationId))
    .limit(1);
  if (!org) throw notFound("workspace");
  const settings = await getSettings(db, org.id);
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    logo: org.logo ?? null,
    role: principal.role,
    canCreateWorkspace: canCreateWorkspace(principal),
    aiAccessEnabled: settings.aiAccessEnabled,
    aiWriteEnabled: settings.aiWriteEnabled,
    aiWriteReview: settings.aiWriteReview,
    aiMemoryEnabled: settings.aiMemoryEnabled,
    aiMemoryDefault: settings.aiMemoryDefault,
    memoryRetentionMaxMonths: settings.memoryRetentionMaxMonths,
    publicLinksEnabled: settings.publicLinksEnabled,
  };
}

/** Workspaces one person may own; keeps a single account from filling an instance. */
export const MAX_OWNED_WORKSPACES = 10;

/**
 * Cloud: every person may open further workspaces. Self-hosted: owners and admins only, because everyone
 * else is on the instance by invitation.
 */
export function canCreateWorkspace(
  principal: Principal,
  mode: "self-hosted" | "cloud" = env.DEPLOYMENT_MODE,
): boolean {
  if (principal.via !== "session") return false;
  return mode === "cloud" || principal.role === "owner" || principal.role === "admin";
}

/** A further workspace owned by the caller. The session keeps its workspace; the app switches afterwards. */
export async function createAnotherWorkspace(
  db: Database,
  principal: Principal,
  input: { name: string },
  meta?: RequestMeta,
) {
  assert(
    canCreateWorkspace(principal),
    "workspace.create_not_allowed",
    "You cannot create another workspace.",
  );
  const [owned] = await db
    .select({ n: count() })
    .from(member)
    .where(and(eq(member.userId, principal.userId), eq(member.role, "owner")));
  if ((owned?.n ?? 0) >= MAX_OWNED_WORKSPACES) {
    throw conflict("workspace.too_many", `You can own at most ${MAX_OWNED_WORKSPACES} workspaces.`, {
      max: MAX_OWNED_WORKSPACES,
    });
  }
  const id = await createWorkspace(db, { name: input.name, ownerId: principal.userId });
  const [org] = await db.select().from(organization).where(eq(organization.id, id)).limit(1);
  if (!org) throw notFound("workspace");
  await appendAudit(
    db,
    { ...principal, organizationId: id, role: "owner" },
    { action: "workspace.create", target: { type: "workspace", id, label: org.name } },
    meta,
  );
  return { id: org.id, name: org.name, slug: org.slug };
}

export async function updateWorkspace(
  db: Database,
  principal: Principal,
  input: {
    name?: string;
    slug?: string;
    aiAccessEnabled?: boolean;
    aiWriteEnabled?: boolean;
    /** AI changes to shared pages wait in the Inbox for approval. */
    aiWriteReview?: boolean;
    /** AI clients may keep memory in people's private spaces (each person can still opt out). */
    aiMemoryEnabled?: boolean;
    /** Memory for people who have not decided: "ask" (off until they turn it on) or "on". */
    aiMemoryDefault?: AiMemoryDefault;
    /** Deletes memory entries neither changed nor read by AI for this many months, for everyone; null: no cap. */
    memoryRetentionMaxMonths?: number | null;
    /** Editors may share single pages by a public read-only link. */
    publicLinksEnabled?: boolean;
  },
  meta?: RequestMeta,
) {
  assert(
    canManageWorkspace(principal),
    "access.admin_only",
    "Only workspace admins can change workspace settings.",
  );
  if (
    input.memoryRetentionMaxMonths != null &&
    !(MEMORY_RETENTION_MAX_MONTHS as readonly number[]).includes(input.memoryRetentionMaxMonths)
  ) {
    throw invalid(
      "memory.retention_cap_invalid",
      `Retention must be one of ${MEMORY_RETENTION_MAX_MONTHS.join(", ")} months, or none.`,
      { months: MEMORY_RETENTION_MAX_MONTHS },
    );
  }
  const slug = input.slug === undefined ? undefined : slugify(input.slug, "workspace");
  if (slug !== undefined) {
    const [taken] = await db
      .select({ id: organization.id })
      .from(organization)
      .where(and(eq(organization.slug, slug), ne(organization.id, principal.organizationId)))
      .limit(1);
    if (taken) throw conflict("workspace.slug_taken", "Another workspace already uses this URL name.");
  }
  if (input.name !== undefined || slug !== undefined) {
    await db
      .update(organization)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(slug !== undefined ? { slug } : {}),
      })
      .where(eq(organization.id, principal.organizationId));
  }
  if (
    input.aiAccessEnabled !== undefined ||
    input.aiWriteEnabled !== undefined ||
    input.aiWriteReview !== undefined ||
    input.aiMemoryEnabled !== undefined ||
    input.aiMemoryDefault !== undefined ||
    input.memoryRetentionMaxMonths !== undefined ||
    input.publicLinksEnabled !== undefined
  ) {
    // A lower cap acts on its own: tell the people whose entries it makes due (counts only).
    const newCap = input.memoryRetentionMaxMonths;
    const capChanges =
      newCap != null
        ? await retentionCapChanges(db, principal.organizationId, newCap)
        : new Map<string, number>();
    const values = {
      ...(input.aiAccessEnabled !== undefined ? { aiAccessEnabled: input.aiAccessEnabled } : {}),
      ...(input.aiWriteEnabled !== undefined ? { aiWriteEnabled: input.aiWriteEnabled } : {}),
      ...(input.aiWriteReview !== undefined ? { aiWriteReview: input.aiWriteReview } : {}),
      ...(input.aiMemoryEnabled !== undefined ? { aiMemoryEnabled: input.aiMemoryEnabled } : {}),
      ...(input.aiMemoryDefault !== undefined ? { aiMemoryDefault: input.aiMemoryDefault } : {}),
      ...(input.memoryRetentionMaxMonths !== undefined
        ? { memoryRetentionMaxMonths: input.memoryRetentionMaxMonths }
        : {}),
      ...(input.publicLinksEnabled !== undefined ? { publicLinksEnabled: input.publicLinksEnabled } : {}),
    };
    await db
      .insert(workspaceSettings)
      .values({ organizationId: principal.organizationId, ...values })
      .onConflictDoUpdate({ target: workspaceSettings.organizationId, set: values });
    if (newCap != null) await notifyRetentionCap(db, principal.organizationId, capChanges, newCap);
  }
  await appendAudit(
    db,
    principal,
    { action: "workspace.update", metadata: { ...input, ...(slug !== undefined ? { slug } : {}) } },
    meta,
  );
  forgetWorkspacePolicy(principal);
  return getWorkspace(db, principal);
}
