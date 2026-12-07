import type { Database } from "@octavo/db";
import { type AiMemoryDefault, organization, workspaceSettings } from "@octavo/db/schema";
import { and, eq, ne } from "drizzle-orm";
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
    aiAccessEnabled: settings.aiAccessEnabled,
    aiWriteEnabled: settings.aiWriteEnabled,
    aiWriteReview: settings.aiWriteReview,
    aiMemoryEnabled: settings.aiMemoryEnabled,
    aiMemoryDefault: settings.aiMemoryDefault,
    memoryRetentionMaxMonths: settings.memoryRetentionMaxMonths,
  };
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
    input.memoryRetentionMaxMonths !== undefined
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
