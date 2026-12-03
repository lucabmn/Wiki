import type { Database } from "@octavo/db";
import { member, memberSettings, organization, user, workspaceSettings } from "@octavo/db/schema";
import { and, eq } from "drizzle-orm";
import { forbidden } from "./errors.ts";

export const WORKSPACE_ROLES = ["owner", "admin", "editor", "viewer"] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

/**
 * `wiki:read` / `wiki:write`: the shared wiki. `notes`: the person's private space (notes and AI memory);
 * without it the private space does not exist for the caller. AI writes there also need memory switched on.
 */
export const SCOPES = ["wiki:read", "wiki:write", "notes"] as const;
export type Scope = (typeof SCOPES)[number];
export const ALL_SCOPES: ReadonlyArray<Scope> = SCOPES;
export const NOTES_SCOPE = "notes" satisfies Scope;

export type Principal = {
  userId: string;
  organizationId: string;
  role: WorkspaceRole;
  via: "session" | "api_key" | "oauth";
  scopes: ReadonlyArray<Scope>;
  /** For the audit log, e.g. "Mara Lindqvist" or "Claude (OAuth)". */
  actorLabel: string;
  /** The client acting for the person ("Claude", an API key's name); unset in the app. Shown as "via …". */
  client?: string | null;
};

const isRole = (v: string): v is WorkspaceRole => (WORKSPACE_ROLES as readonly string[]).includes(v);

export const hasScope = (principal: Principal, scope: Scope) => principal.scopes.includes(scope);

export function parseScopes(value: unknown): Scope[] {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\s,]+/) : [];
  return SCOPES.filter((s) => list.includes(s));
}

/** Workspace switches and names that decide what an AI caller may do; loaded once per request. */
export type WorkspacePolicy = {
  workspaceName: string;
  personName: string;
  aiAccessEnabled: boolean;
  aiWriteEnabled: boolean;
  /** Admin switch: AI clients may keep memory in people's private spaces. */
  aiMemoryEnabled: boolean;
  /** The person's own switch for the same. */
  personalMemoryEnabled: boolean;
};

const policies = new WeakMap<Principal, Promise<WorkspacePolicy>>();

async function membership(db: Database, userId: string, organizationId: string) {
  const [row] = await db
    .select({
      role: member.role,
      personName: user.name,
      workspaceName: organization.name,
      aiAccessEnabled: workspaceSettings.aiAccessEnabled,
      aiWriteEnabled: workspaceSettings.aiWriteEnabled,
      aiMemoryEnabled: workspaceSettings.aiMemoryEnabled,
      personalMemoryEnabled: memberSettings.aiMemoryEnabled,
    })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .leftJoin(workspaceSettings, eq(workspaceSettings.organizationId, member.organizationId))
    .leftJoin(
      memberSettings,
      and(eq(memberSettings.organizationId, member.organizationId), eq(memberSettings.userId, member.userId)),
    )
    .where(and(eq(member.userId, userId), eq(member.organizationId, organizationId)))
    .limit(1);
  if (!row || !isRole(row.role)) throw forbidden("You are not a member of this workspace.");
  const policy: WorkspacePolicy = {
    workspaceName: row.workspaceName,
    personName: row.personName,
    aiAccessEnabled: row.aiAccessEnabled ?? true,
    aiWriteEnabled: row.aiWriteEnabled ?? false,
    aiMemoryEnabled: row.aiMemoryEnabled ?? true,
    personalMemoryEnabled: row.personalMemoryEnabled ?? true,
  };
  return { role: row.role, name: row.personName, policy };
}

function remember(principal: Principal, policy: WorkspacePolicy): Principal {
  policies.set(principal, Promise.resolve(policy));
  return principal;
}

/**
 * The workspace's AI switches and names for this caller. Principals built here already carry them, so
 * a request reads them once; settings changed mid-request apply from the next request.
 */
export function workspacePolicy(db: Database, principal: Principal): Promise<WorkspacePolicy> {
  let policy = policies.get(principal);
  if (!policy) {
    policy = membership(db, principal.userId, principal.organizationId).then((m) => m.policy);
    policies.set(principal, policy);
  }
  return policy;
}

/** Drops the cached policy after a settings change made with this principal. */
export function forgetWorkspacePolicy(principal: Principal) {
  policies.delete(principal);
}

/** Browser session: full scopes, workspace = the session's active organization. */
export async function principalFromSession(
  db: Database,
  session: { userId: string; activeOrganizationId?: string | null | undefined },
): Promise<Principal> {
  if (!session.activeOrganizationId) throw forbidden("Choose a workspace first.");
  const m = await membership(db, session.userId, session.activeOrganizationId);
  return remember(
    {
      userId: session.userId,
      organizationId: session.activeOrganizationId,
      role: m.role,
      via: "session",
      scopes: ALL_SCOPES,
      actorLabel: m.name,
    },
    m.policy,
  );
}

/** API key: metadata carries `{ organizationId, scopes }`, set when the key is created. */
export async function principalFromApiKey(
  db: Database,
  key: { userId: string; name?: string | null; metadata?: unknown },
): Promise<Principal> {
  const meta = (key.metadata ?? {}) as { organizationId?: unknown; scopes?: unknown };
  if (typeof meta.organizationId !== "string") throw forbidden("This API key is not bound to a workspace.");
  const m = await membership(db, key.userId, meta.organizationId);
  return remember(
    {
      userId: key.userId,
      organizationId: meta.organizationId,
      role: m.role,
      via: "api_key",
      scopes: parseScopes(meta.scopes ?? ["wiki:read"]),
      actorLabel: `${m.name} (API key${key.name ? ` "${key.name}"` : ""})`,
      client: key.name?.trim() || "API key",
    },
    m.policy,
  );
}

/** OAuth access token (MCP): user from `sub`, workspace from the user's membership, scopes from the token. */
export async function principalFromOAuth(
  db: Database,
  token: { userId: string; organizationId: string; scopes: unknown; clientName?: string | null },
): Promise<Principal> {
  const m = await membership(db, token.userId, token.organizationId);
  return remember(
    {
      userId: token.userId,
      organizationId: token.organizationId,
      role: m.role,
      via: "oauth",
      scopes: parseScopes(token.scopes),
      actorLabel: `${token.clientName ?? "OAuth client"} for ${m.name}`,
      client: token.clientName?.trim() || "OAuth client",
    },
    m.policy,
  );
}
