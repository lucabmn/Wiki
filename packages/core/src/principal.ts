import type { Database } from "@octavo/db";
import {
  type AiMemoryDefault,
  member,
  memberSettings,
  oauthConnectionSettings,
  organization,
  user,
  workspaceSettings,
} from "@octavo/db/schema";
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
  /**
   * The person applies content an AI client drafted (an approved proposal): pages keep the AI provenance
   * (`aiEditedVia`) although the change is made in the app.
   */
  aiDrafted?: boolean;
  /**
   * AI callers: the shared spaces this credential (API key or OAuth connection) is limited to; null or unset
   * means every space the person can read. Sessions never carry it.
   */
  spaceIds?: ReadonlyArray<string> | null;
};

const isRole = (v: string): v is WorkspaceRole => (WORKSPACE_ROLES as readonly string[]).includes(v);

export const hasScope = (principal: Principal, scope: Scope) => principal.scopes.includes(scope);

/** A credential's space list: an array of ids, or null for "no limit". */
export function parseSpaceIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return [...new Set(value.filter((v): v is string => typeof v === "string" && v.length > 0))];
}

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
  /** AI changes to shared pages become proposals the person approves in the Inbox. */
  aiWriteReview: boolean;
  /** Admin switch: AI clients may keep memory in people's private spaces. */
  aiMemoryEnabled: boolean;
  /**
   * Whether the person's AI memory is on: their own choice, or the workspace default while they have not
   * decided. The workspace switch is separate (`aiMemoryEnabled`).
   */
  personalMemoryEnabled: boolean;
  /** The person's own choice; `undecided` until they turn AI memory on or off. */
  personalMemoryChoice: PersonalMemoryChoice;
  /** What applies to people who have not decided: `ask` (off until they opt in) or `on`. */
  aiMemoryDefault: AiMemoryDefault;
  /** Personal retention in months, and the workspace cap; null: none. */
  memoryRetentionMonths: number | null;
  memoryRetentionMaxMonths: number | null;
  /** Inbox notices when an AI client stores or changes memory. */
  memoryNotices: boolean;
};

export type PersonalMemoryChoice = "undecided" | "on" | "off";

export const choiceOf = (enabled: boolean | null | undefined): PersonalMemoryChoice =>
  enabled === true ? "on" : enabled === false ? "off" : "undecided";

/** The person's choice, or the workspace default while they have not decided. */
export const personalMemoryOn = (choice: PersonalMemoryChoice, fallback: AiMemoryDefault): boolean =>
  choice === "undecided" ? fallback === "on" : choice === "on";

const policies = new WeakMap<Principal, Promise<WorkspacePolicy>>();

async function membership(db: Database, userId: string, organizationId: string) {
  const [row] = await db
    .select({
      role: member.role,
      personName: user.name,
      workspaceName: organization.name,
      aiAccessEnabled: workspaceSettings.aiAccessEnabled,
      aiWriteEnabled: workspaceSettings.aiWriteEnabled,
      aiWriteReview: workspaceSettings.aiWriteReview,
      aiMemoryEnabled: workspaceSettings.aiMemoryEnabled,
      aiMemoryDefault: workspaceSettings.aiMemoryDefault,
      memoryRetentionMaxMonths: workspaceSettings.memoryRetentionMaxMonths,
      personalMemoryEnabled: memberSettings.aiMemoryEnabled,
      memoryRetentionMonths: memberSettings.memoryRetentionMonths,
      memoryNotices: memberSettings.memoryNotices,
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
  if (!row || !isRole(row.role))
    throw forbidden("access.not_a_member", "You are not a member of this workspace.");
  const choice = choiceOf(row.personalMemoryEnabled);
  const fallback = row.aiMemoryDefault ?? "ask";
  const policy: WorkspacePolicy = {
    workspaceName: row.workspaceName,
    personName: row.personName,
    aiAccessEnabled: row.aiAccessEnabled ?? true,
    aiWriteEnabled: row.aiWriteEnabled ?? false,
    aiWriteReview: row.aiWriteReview ?? true,
    aiMemoryEnabled: row.aiMemoryEnabled ?? true,
    personalMemoryEnabled: personalMemoryOn(choice, fallback),
    personalMemoryChoice: choice,
    aiMemoryDefault: fallback,
    memoryRetentionMonths: row.memoryRetentionMonths ?? null,
    memoryRetentionMaxMonths: row.memoryRetentionMaxMonths ?? null,
    memoryNotices: row.memoryNotices ?? true,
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
  if (!session.activeOrganizationId) throw forbidden("access.no_workspace", "Choose a workspace first.");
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

/** API key: metadata carries `{ organizationId, scopes, spaceIds? }`, set when the key is created. */
export async function principalFromApiKey(
  db: Database,
  key: { userId: string; name?: string | null; metadata?: unknown },
): Promise<Principal> {
  let meta: unknown = key.metadata ?? {};
  // Better Auth hands metadata back parsed; rows written as text may arrive as a string.
  for (let i = 0; i < 2 && typeof meta === "string"; i++) {
    try {
      meta = JSON.parse(meta) as unknown;
    } catch {
      meta = {};
    }
  }
  const { organizationId, scopes, spaceIds } = meta as {
    organizationId?: unknown;
    scopes?: unknown;
    spaceIds?: unknown;
  };
  if (typeof organizationId !== "string")
    throw forbidden("api.key_unbound", "This API key is not bound to a workspace.");
  const m = await membership(db, key.userId, organizationId);
  return remember(
    {
      userId: key.userId,
      organizationId,
      role: m.role,
      via: "api_key",
      scopes: parseScopes(scopes ?? ["wiki:read"]),
      spaceIds: parseSpaceIds(spaceIds),
      actorLabel: `${m.name} (API key${key.name ? ` "${key.name}"` : ""})`,
      client: key.name?.trim() || "API key",
    },
    m.policy,
  );
}

/** The space list of one OAuth connection; null when it is not limited. */
export async function oauthConnectionSpaces(
  db: Database,
  grant: { organizationId: string; userId: string; clientId: string },
): Promise<string[] | null> {
  const [row] = await db
    .select({ spaceIds: oauthConnectionSettings.spaceIds })
    .from(oauthConnectionSettings)
    .where(
      and(
        eq(oauthConnectionSettings.organizationId, grant.organizationId),
        eq(oauthConnectionSettings.userId, grant.userId),
        eq(oauthConnectionSettings.clientId, grant.clientId),
      ),
    )
    .limit(1);
  return row?.spaceIds ?? null;
}

/**
 * OAuth access token (MCP): user from `sub`, workspace from the user's membership, scopes from the token,
 * space limits from the connection's settings (`clientId`).
 */
export async function principalFromOAuth(
  db: Database,
  token: {
    userId: string;
    organizationId: string;
    scopes: unknown;
    clientName?: string | null;
    clientId?: string | null;
  },
): Promise<Principal> {
  const m = await membership(db, token.userId, token.organizationId);
  const spaceIds = token.clientId
    ? await oauthConnectionSpaces(db, { ...token, clientId: token.clientId })
    : null;
  return remember(
    {
      userId: token.userId,
      organizationId: token.organizationId,
      role: m.role,
      via: "oauth",
      scopes: parseScopes(token.scopes),
      actorLabel: `${token.clientName ?? "OAuth client"} for ${m.name}`,
      client: token.clientName?.trim() || "OAuth client",
      spaceIds,
    },
    m.policy,
  );
}
