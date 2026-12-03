import type { Database } from "@octavo/db";
import { type SpaceKind, space, spaceMember } from "@octavo/db/schema";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { DomainError, forbidden } from "./errors.ts";
import {
  hasScope,
  type Principal,
  type WorkspacePolicy,
  type WorkspaceRole,
  workspacePolicy,
} from "./principal.ts";

export type SpaceRole = "viewer" | "editor" | "manager";
export type SpaceVisibility = "workspace" | "private";
export type SpaceAccessTarget = {
  organizationId: string;
  visibility: SpaceVisibility;
  kind: SpaceKind;
  ownerId: string | null;
};

const SPACE_RANK: Record<SpaceRole, number> = { viewer: 1, editor: 2, manager: 3 };

const WORKSPACE_TO_SPACE: Record<WorkspaceRole, SpaceRole> = {
  owner: "manager",
  admin: "manager",
  editor: "editor",
  viewer: "viewer",
};

const higher = (a: SpaceRole | null, b: SpaceRole | null): SpaceRole | null =>
  !a ? b : !b ? a : SPACE_RANK[a] >= SPACE_RANK[b] ? a : b;

/**
 * The caller's role inside one space, or null when the space is invisible to them.
 * - other tenant: never
 * - personal: its owner only (as editor, so nobody can share, rename or archive it), and only with the
 *   `notes` scope. Workspace owners and admins have no access.
 * - private: owners (as manager) and explicit space members only
 * - workspace: every member with their workspace role, raised by an explicit space membership
 */
export function effectiveSpaceRole(
  principal: Principal,
  target: SpaceAccessTarget,
  membership: SpaceRole | null,
): SpaceRole | null {
  if (target.organizationId !== principal.organizationId) return null;
  if (target.kind === "personal") {
    return target.ownerId === principal.userId && hasScope(principal, "notes") ? "editor" : null;
  }
  if (target.visibility === "private") {
    return principal.role === "owner" ? "manager" : membership;
  }
  return higher(WORKSPACE_TO_SPACE[principal.role], membership);
}

const canWrite = (principal: Principal) => hasScope(principal, "wiki:write");

export function canReadSpace(
  role: SpaceRole | null,
  principal: Principal,
  kind: SpaceKind = "standard",
): boolean {
  return role !== null && (kind === "personal" || hasScope(principal, "wiki:read"));
}

/**
 * Editing pages. In the shared wiki this needs the `wiki:write` scope; in one's own private space the role
 * already implies the `notes` scope. AI callers additionally pass `assertAiMayWrite`.
 */
export function canEditPages(
  role: SpaceRole | null,
  principal: Principal,
  kind: SpaceKind = "standard",
): boolean {
  if (role === null || SPACE_RANK[role] < SPACE_RANK.editor) return false;
  return kind === "personal" || canWrite(principal);
}

export function canManageSpace(role: SpaceRole | null, principal: Principal): boolean {
  return role === "manager" && canWrite(principal);
}

/** Viewers can comment; comments are a write, so they need the write scope too. */
export function canComment(role: SpaceRole | null, principal: Principal): boolean {
  return role !== null && canWrite(principal);
}

export function canCreateSpace(principal: Principal): boolean {
  return principal.role !== "viewer" && canWrite(principal);
}

/** Members, SSO, integrations, API keys, audit log. Never available to AI clients. */
export function canManageWorkspace(principal: Principal): boolean {
  return (principal.role === "owner" || principal.role === "admin") && principal.via === "session";
}

export type AiAccessSettings = { aiAccessEnabled: boolean; aiWriteEnabled: boolean };

/** Extra gate for MCP/REST callers on top of the normal checks. Sessions pass untouched. */
export function aiAccessAllowed(principal: Principal, settings: AiAccessSettings, write: boolean): boolean {
  if (principal.via === "session") return true;
  if (!settings.aiAccessEnabled) return false;
  return !write || (settings.aiWriteEnabled && canWrite(principal));
}

/** Why an AI caller may not write somewhere, worded for the person or model reading it. */
export const AI_WRITE_DENIED = {
  aiWriteOff:
    'This workspace does not allow AI assistants to create or edit pages in the shared wiki. A workspace owner or admin can turn on "Allow AI to write" in Octavo under Settings > Integrations. Reading still works, and so does writing to the private notes if memory is on.',
  readOnly:
    'This connection may not write to the shared wiki. Reconnect and allow "Create and edit pages as you", or use an API key with write access.',
  memoryOffWorkspace:
    'AI memory is turned off for this workspace, so AI assistants cannot write to private notes. A workspace owner or admin can turn on "AI memory" in Octavo under Settings > Integrations. Reading private notes still works.',
  memoryOffPerson:
    "The person turned AI memory off for themselves, so AI assistants cannot write to their private notes. They can turn it back on in Octavo under Settings > Profile > AI memory. Reading private notes still works.",
} as const;

export type AiWriteDenial = keyof typeof AI_WRITE_DENIED;

/** The reason an AI caller may not write into a space of this kind, or null when it may. */
export function aiWriteDenial(
  principal: Principal,
  policy: WorkspacePolicy,
  kind: SpaceKind,
): AiWriteDenial | null {
  if (principal.via === "session") return null;
  if (kind === "personal") {
    if (!policy.aiMemoryEnabled) return "memoryOffWorkspace";
    if (!policy.personalMemoryEnabled) return "memoryOffPerson";
    return null;
  }
  if (!canWrite(principal)) return "readOnly";
  if (!policy.aiWriteEnabled) return "aiWriteOff";
  return null;
}

/** Workspace switches for AI writes, per area. Sessions pass without a query. */
export async function assertAiMayWrite(db: Database, principal: Principal, kind: SpaceKind): Promise<void> {
  if (principal.via === "session") return;
  const reason = aiWriteDenial(principal, await workspacePolicy(db, principal), kind);
  if (reason) throw new DomainError("FORBIDDEN", AI_WRITE_DENIED[reason], { reason });
}

export function assert(condition: boolean, message?: string): asserts condition {
  if (!condition) throw forbidden(message);
}

/**
 * Which spaces the caller can read, as SQL over `space`: workspace-visible spaces, private spaces they
 * belong to (owners: all), and their own personal space when the credential has the `notes` scope.
 * Personal spaces of others never match, whatever the caller's role.
 */
export function readableSpaceCondition(principal: Principal) {
  const shared = hasScope(principal, "wiki:read")
    ? and(
        eq(space.kind, "standard"),
        or(
          eq(space.visibility, "workspace"),
          principal.role === "owner"
            ? sql`true`
            : sql`exists (select 1 from ${spaceMember} where ${spaceMember.spaceId} = ${space.id} and ${spaceMember.userId} = ${principal.userId})`,
        ),
      )
    : undefined;
  const personal = hasScope(principal, "notes")
    ? and(eq(space.kind, "personal"), eq(space.ownerId, principal.userId))
    : undefined;
  return and(
    eq(space.organizationId, principal.organizationId),
    isNull(space.archivedAt),
    or(shared ?? sql`false`, personal ?? sql`false`),
  );
}

/** Space ids the principal can read. */
export async function accessibleSpaceIds(db: Database, principal: Principal): Promise<string[]> {
  if (!hasScope(principal, "wiki:read") && !hasScope(principal, "notes")) return [];
  const rows = await db.select({ id: space.id }).from(space).where(readableSpaceCondition(principal));
  return rows.map((r) => r.id);
}

/** Loads a space and the caller's role in it; the role is null when the space is invisible. */
export async function spaceRoleFor(
  db: Database,
  principal: Principal,
  spaceId: string,
): Promise<{ role: SpaceRole | null; space: typeof space.$inferSelect } | null> {
  const [row] = await db
    .select({ space, membership: spaceMember.role })
    .from(space)
    .leftJoin(spaceMember, and(eq(spaceMember.spaceId, space.id), eq(spaceMember.userId, principal.userId)))
    .where(and(eq(space.id, spaceId), eq(space.organizationId, principal.organizationId)))
    .limit(1);
  if (!row) return null;
  return { space: row.space, role: effectiveSpaceRole(principal, row.space, row.membership ?? null) };
}
