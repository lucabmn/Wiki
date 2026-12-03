import type { Database } from "@octavo/db";
import { organization, workspaceSettings } from "@octavo/db/schema";
import { and, eq, ne } from "drizzle-orm";
import { assert, canManageWorkspace } from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { conflict, notFound } from "./errors.ts";
import { forgetWorkspacePolicy, type Principal } from "./principal.ts";
import { slugify } from "./slug.ts";

export async function getSettings(db: Database, organizationId: string) {
  const [row] = await db
    .select()
    .from(workspaceSettings)
    .where(eq(workspaceSettings.organizationId, organizationId))
    .limit(1);
  return row ?? { organizationId, aiAccessEnabled: true, aiWriteEnabled: false, aiMemoryEnabled: true };
}

export async function getWorkspace(db: Database, principal: Principal) {
  const [org] = await db
    .select()
    .from(organization)
    .where(eq(organization.id, principal.organizationId))
    .limit(1);
  if (!org) throw notFound("Workspace");
  const settings = await getSettings(db, org.id);
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    logo: org.logo ?? null,
    role: principal.role,
    aiAccessEnabled: settings.aiAccessEnabled,
    aiWriteEnabled: settings.aiWriteEnabled,
    aiMemoryEnabled: settings.aiMemoryEnabled,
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
    /** AI clients may keep memory in people's private spaces (each person can still opt out). */
    aiMemoryEnabled?: boolean;
  },
  meta?: RequestMeta,
) {
  assert(canManageWorkspace(principal), "Only workspace admins can change workspace settings.");
  const slug = input.slug === undefined ? undefined : slugify(input.slug, "workspace");
  if (slug !== undefined) {
    const [taken] = await db
      .select({ id: organization.id })
      .from(organization)
      .where(and(eq(organization.slug, slug), ne(organization.id, principal.organizationId)))
      .limit(1);
    if (taken) throw conflict("Another workspace already uses this URL name.");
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
    input.aiMemoryEnabled !== undefined
  ) {
    const values = {
      ...(input.aiAccessEnabled !== undefined ? { aiAccessEnabled: input.aiAccessEnabled } : {}),
      ...(input.aiWriteEnabled !== undefined ? { aiWriteEnabled: input.aiWriteEnabled } : {}),
      ...(input.aiMemoryEnabled !== undefined ? { aiMemoryEnabled: input.aiMemoryEnabled } : {}),
    };
    await db
      .insert(workspaceSettings)
      .values({ organizationId: principal.organizationId, ...values })
      .onConflictDoUpdate({ target: workspaceSettings.organizationId, set: values });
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
