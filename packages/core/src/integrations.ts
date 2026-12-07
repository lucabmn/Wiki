import type { Database } from "@octavo/db";
import {
  apikey,
  member,
  memberSettings,
  organization,
  auditLog,
  oauthAccessToken,
  oauthClient,
  oauthConnectionSettings,
  oauthConsent,
  oauthRefreshToken,
  space,
  user,
  workspaceSettings,
} from "@octavo/db/schema";
import { and, desc, eq, inArray, isNull, like, sql } from "drizzle-orm";
import { assert, canManageWorkspace, readableSpaceCondition } from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { forbidden, invalid, notFound } from "./errors.ts";
import { parseScopes, parseSpaceIds, type Principal, principalFromSession, type Scope } from "./principal.ts";

/** Settings screens are for people in a browser, never for API keys or AI clients. */
function assertSession(principal: Principal) {
  assert(principal.via === "session", "api.browser_only", "Manage integrations from Octavo in your browser.");
}

const mayManageOthers = (principal: Principal) => canManageWorkspace(principal);

const MAX_KEY_SPACES = 200;

/**
 * A credential's space list as given (null: no limit), checked against what the person can read: only shared
 * spaces they can open in Octavo. A credential can never reach more than its person.
 */
export async function checkCredentialSpaces(
  db: Database,
  person: Principal,
  spaceIds: string[] | null | undefined,
): Promise<string[] | null> {
  if (spaceIds === null || spaceIds === undefined) return null;
  const ids = [...new Set(spaceIds)];
  if (ids.length > MAX_KEY_SPACES) {
    throw invalid("integration.too_many_spaces", `Choose at most ${MAX_KEY_SPACES} spaces.`, {
      max: MAX_KEY_SPACES,
    });
  }
  if (!ids.length) return [];
  const asPerson: Principal = { ...person, via: "session", spaceIds: null };
  const rows = await db
    .select({ id: space.id })
    .from(space)
    .where(and(inArray(space.id, ids), eq(space.kind, "standard"), readableSpaceCondition(asPerson)));
  if (rows.length !== ids.length)
    throw invalid(
      "integration.spaces_not_shared",
      "Choose only shared spaces the person can open in Octavo.",
    );
  return ids;
}

// ---------------------------------------------------------------------------
// OAuth connections (MCP clients such as Claude or Langdock)
// ---------------------------------------------------------------------------

/**
 * The live grant behind an OAuth access token: the person's consent for this client in this workspace.
 * Revoking a connection deletes the consent, so tokens stop working immediately even before they expire.
 */
export async function activeOAuthGrant(
  db: Database,
  grant: { clientId: string; userId: string; organizationId: string },
): Promise<{ clientName: string | null } | null> {
  const [row] = await db
    .select({ clientName: oauthClient.name, disabled: oauthClient.disabled })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(
      and(
        eq(oauthConsent.clientId, grant.clientId),
        eq(oauthConsent.userId, grant.userId),
        eq(oauthConsent.referenceId, grant.organizationId),
      ),
    )
    .limit(1);
  if (!row || row.disabled) return null;
  return { clientName: row.clientName };
}

export type Connection = {
  clientId: string;
  clientName: string;
  clientUri: string | null;
  redirectHost: string | null;
  userId: string;
  userName: string;
  mine: boolean;
  scopes: Scope[];
  /** Shared spaces the client may use; null = every space the person can read. */
  spaceIds: string[] | null;
  connectedAt: Date;
  lastUsedAt: Date | null;
};

const hostOf = (uri: string | undefined) => {
  try {
    return uri ? new URL(uri).host : null;
  } catch {
    return null;
  }
};

/** OAuth clients connected to this workspace: your own, or everyone's for owners and admins. */
export async function listConnections(db: Database, principal: Principal): Promise<Connection[]> {
  assertSession(principal);
  const lastUsed = sql<string | null>`(
    select max(${auditLog.createdAt}) from ${auditLog}
    where ${auditLog.organizationId} = ${principal.organizationId}
      and ${auditLog.actorType} = 'oauth_client'
      and ${auditLog.actorId} = ${oauthConsent.userId}
      and ${auditLog.metadata} ->> 'clientId' = ${oauthConsent.clientId}
  )`;
  const rows = await db
    .select({
      clientId: oauthConsent.clientId,
      clientName: oauthClient.name,
      clientUri: oauthClient.uri,
      redirectUris: oauthClient.redirectUris,
      userId: user.id,
      userName: user.name,
      scopes: oauthConsent.scopes,
      spaceIds: oauthConnectionSettings.spaceIds,
      connectedAt: oauthConsent.createdAt,
      lastUsedAt: lastUsed,
    })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .innerJoin(user, eq(user.id, oauthConsent.userId))
    .leftJoin(
      oauthConnectionSettings,
      and(
        eq(oauthConnectionSettings.organizationId, oauthConsent.referenceId),
        eq(oauthConnectionSettings.userId, oauthConsent.userId),
        eq(oauthConnectionSettings.clientId, oauthConsent.clientId),
      ),
    )
    .where(
      and(
        eq(oauthConsent.referenceId, principal.organizationId),
        mayManageOthers(principal) ? undefined : eq(oauthConsent.userId, principal.userId),
      ),
    )
    .orderBy(desc(oauthConsent.createdAt));
  return rows.map((r) => ({
    clientId: r.clientId,
    clientName: r.clientName ?? "Unnamed client",
    clientUri: r.clientUri,
    redirectHost: hostOf(r.redirectUris[0]),
    userId: r.userId,
    userName: r.userName,
    mine: r.userId === principal.userId,
    scopes: parseScopes(r.scopes),
    spaceIds: r.spaceIds ?? null,
    connectedAt: r.connectedAt,
    lastUsedAt: r.lastUsedAt ? new Date(r.lastUsedAt) : null,
  }));
}

/** Disconnects one client for one person in this workspace and revokes its tokens. */
export async function revokeConnection(
  db: Database,
  principal: Principal,
  input: { clientId: string; userId: string },
  meta?: RequestMeta,
) {
  assertSession(principal);
  if (input.userId !== principal.userId) {
    assert(
      mayManageOthers(principal),
      "integration.others_admin_only",
      "Only workspace admins can disconnect other people's clients.",
    );
  }
  const grant = and(
    eq(oauthConsent.clientId, input.clientId),
    eq(oauthConsent.userId, input.userId),
    eq(oauthConsent.referenceId, principal.organizationId),
  );
  const [client] = await db
    .select({ name: oauthClient.name })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(grant)
    .limit(1);
  if (!client) throw notFound("connection");
  const now = new Date();
  await db.delete(oauthConsent).where(grant);
  await db
    .delete(oauthConnectionSettings)
    .where(
      and(
        eq(oauthConnectionSettings.organizationId, principal.organizationId),
        eq(oauthConnectionSettings.userId, input.userId),
        eq(oauthConnectionSettings.clientId, input.clientId),
      ),
    );
  await db
    .update(oauthRefreshToken)
    .set({ revoked: now })
    .where(
      and(
        eq(oauthRefreshToken.clientId, input.clientId),
        eq(oauthRefreshToken.userId, input.userId),
        eq(oauthRefreshToken.referenceId, principal.organizationId),
        isNull(oauthRefreshToken.revoked),
      ),
    );
  await db
    .update(oauthAccessToken)
    .set({ revoked: now })
    .where(
      and(
        eq(oauthAccessToken.clientId, input.clientId),
        eq(oauthAccessToken.userId, input.userId),
        eq(oauthAccessToken.referenceId, principal.organizationId),
        isNull(oauthAccessToken.revoked),
      ),
    );
  await appendAudit(
    db,
    principal,
    {
      action: "oauth.revoke",
      target: { type: "oauth_client", id: input.clientId, label: client.name },
      metadata: { userId: input.userId },
    },
    meta,
  );
}

/**
 * Limits one of your OAuth connections to some shared spaces (null: every space you can read). Admins may
 * narrow other people's connections too, but only to spaces that person can read.
 */
export async function setConnectionSpaces(
  db: Database,
  principal: Principal,
  input: { clientId: string; userId: string; spaceIds: string[] | null },
  meta?: RequestMeta,
) {
  assertSession(principal);
  if (input.userId !== principal.userId) {
    assert(
      mayManageOthers(principal),
      "integration.others_admin_only",
      "Only workspace admins can change other people's connections.",
    );
  }
  const [consent] = await db
    .select({ name: oauthClient.name })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(
      and(
        eq(oauthConsent.clientId, input.clientId),
        eq(oauthConsent.userId, input.userId),
        eq(oauthConsent.referenceId, principal.organizationId),
      ),
    )
    .limit(1);
  if (!consent) throw notFound("connection");
  const person =
    input.userId === principal.userId
      ? principal
      : await principalFromSession(db, {
          userId: input.userId,
          activeOrganizationId: principal.organizationId,
        });
  const spaceIds = await checkCredentialSpaces(db, person, input.spaceIds);
  await db
    .insert(oauthConnectionSettings)
    .values({
      organizationId: principal.organizationId,
      userId: input.userId,
      clientId: input.clientId,
      spaceIds,
    })
    .onConflictDoUpdate({
      target: [
        oauthConnectionSettings.organizationId,
        oauthConnectionSettings.userId,
        oauthConnectionSettings.clientId,
      ],
      set: { spaceIds, updatedAt: new Date() },
    });
  await appendAudit(
    db,
    principal,
    {
      action: "oauth.spaces_set",
      target: { type: "oauth_client", id: input.clientId, label: consent.name },
      metadata: { userId: input.userId, spaceIds },
    },
    meta,
  );
  return { spaceIds };
}

// ---------------------------------------------------------------------------
// API keys (created through Better Auth, which stores them hashed)
// ---------------------------------------------------------------------------

export type ApiKeyMetadata = { organizationId: string; scopes: Scope[]; spaceIds?: string[] | null };

/** Better Auth stores metadata as JSON text (older rows double-encoded). */
export function parseKeyMetadata(raw: unknown): ApiKeyMetadata | null {
  let value = raw;
  for (let i = 0; i < 2 && typeof value === "string"; i++) {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const meta = value as { organizationId?: unknown; scopes?: unknown };
  if (typeof meta.organizationId !== "string") return null;
  return {
    organizationId: meta.organizationId,
    scopes: parseScopes(meta.scopes ?? ["wiki:read"]),
    spaceIds: parseSpaceIds((meta as { spaceIds?: unknown }).spaceIds),
  };
}

/**
 * Scopes a person may put on a key: a key can never do more than its creator. Viewers cannot write to the
 * shared wiki; everyone may give a key access to their own private notes (`notes`).
 */
export function allowedKeyScopes(principal: Principal): Scope[] {
  return principal.role === "viewer" ? ["wiki:read", "notes"] : ["wiki:read", "wiki:write", "notes"];
}

export function assertMayCreateApiKey(principal: Principal, scopes: Scope[]) {
  assertSession(principal);
  if (!scopes.includes("wiki:read"))
    throw forbidden("integration.key_needs_read", "Every key needs read access to the wiki.");
  const allowed = allowedKeyScopes(principal);
  if (scopes.some((s) => !allowed.includes(s)))
    throw forbidden("integration.key_viewer_write", "Viewers cannot create keys that edit the wiki.");
}

export type ApiKeyRow = {
  id: string;
  name: string;
  start: string | null;
  scopes: Scope[];
  /** Shared spaces the key may use; null = every space its owner can read. */
  spaceIds: string[] | null;
  ownerId: string;
  ownerName: string;
  mine: boolean;
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
};

/** Keys of this workspace: your own, or all of them for owners and admins. */
export async function listApiKeys(db: Database, principal: Principal): Promise<ApiKeyRow[]> {
  assertSession(principal);
  const rows = await db
    .select({
      id: apikey.id,
      name: apikey.name,
      start: apikey.start,
      metadata: apikey.metadata,
      ownerId: apikey.referenceId,
      ownerName: user.name,
      createdAt: apikey.createdAt,
      lastRequest: apikey.lastRequest,
      expiresAt: apikey.expiresAt,
      enabled: apikey.enabled,
    })
    .from(apikey)
    .innerJoin(user, eq(user.id, apikey.referenceId))
    .where(mayManageOthers(principal) ? undefined : eq(apikey.referenceId, principal.userId))
    .orderBy(desc(apikey.createdAt));
  return rows.flatMap((r) => {
    const meta = parseKeyMetadata(r.metadata);
    if (!meta || meta.organizationId !== principal.organizationId || r.enabled === false) return [];
    return [
      {
        id: r.id,
        name: r.name ?? "Unnamed key",
        start: r.start,
        scopes: meta.scopes,
        spaceIds: meta.spaceIds ?? null,
        ownerId: r.ownerId,
        ownerName: r.ownerName,
        mine: r.ownerId === principal.userId,
        createdAt: r.createdAt,
        lastUsedAt: r.lastRequest,
        expiresAt: r.expiresAt,
      },
    ];
  });
}

/** Renames one of your keys or changes the spaces it may use (null: no limit). */
export async function updateApiKey(
  db: Database,
  principal: Principal,
  id: string,
  input: { name?: string; spaceIds?: string[] | null },
  meta?: RequestMeta,
) {
  const key = (await listApiKeys(db, principal)).find((k) => k.id === id);
  if (!key) throw notFound("api_key");
  assert(
    key.mine,
    "integration.key_own_only",
    "You can only change your own keys. Admins can revoke other people's keys.",
  );
  const [row] = await db.select({ metadata: apikey.metadata }).from(apikey).where(eq(apikey.id, id)).limit(1);
  const current = parseKeyMetadata(row?.metadata);
  if (!current) throw notFound("api_key");
  const spaceIds =
    input.spaceIds === undefined
      ? (current.spaceIds ?? null)
      : await checkCredentialSpaces(db, principal, input.spaceIds);
  const name = input.name?.trim();
  await db
    .update(apikey)
    .set({
      metadata: JSON.stringify({ ...current, spaceIds }),
      ...(name ? { name } : {}),
      updatedAt: new Date(),
    })
    .where(eq(apikey.id, id));
  await appendAudit(
    db,
    principal,
    {
      action: "api_key.update",
      target: { type: "api_key", id, label: name ?? key.name },
      metadata: { spaceIds, ...(name ? { renamed: true } : {}) },
    },
    meta,
  );
  return { ...key, name: name ?? key.name, spaceIds };
}

export async function revokeApiKey(db: Database, principal: Principal, id: string, meta?: RequestMeta) {
  const keys = await listApiKeys(db, principal);
  const key = keys.find((k) => k.id === id);
  if (!key) throw notFound("api_key");
  await db.delete(apikey).where(eq(apikey.id, id));
  await appendAudit(
    db,
    principal,
    {
      action: "api_key.revoke",
      target: { type: "api_key", id, label: key.name },
      metadata: { ownerId: key.ownerId },
    },
    meta,
  );
}

// ---------------------------------------------------------------------------
// AI activity
// ---------------------------------------------------------------------------

/** Latest `ai.*` audit rows: the whole workspace for owners and admins, otherwise your own. */
export async function aiActivity(db: Database, principal: Principal, limit = 20) {
  assertSession(principal);
  return db
    .select({
      id: auditLog.id,
      action: auditLog.action,
      actorType: auditLog.actorType,
      actorLabel: auditLog.actorLabel,
      targetType: auditLog.targetType,
      targetId: auditLog.targetId,
      targetLabel: auditLog.targetLabel,
      metadata: auditLog.metadata,
      createdAt: auditLog.createdAt,
    })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.organizationId, principal.organizationId),
        like(auditLog.action, "ai.%"),
        mayManageOthers(principal) ? undefined : eq(auditLog.actorId, principal.userId),
      ),
    )
    .orderBy(desc(auditLog.createdAt))
    .limit(Math.min(limit, 100));
}

// ---------------------------------------------------------------------------
// Consent screen
// ---------------------------------------------------------------------------

/** Loopback redirect URIs match regardless of port (RFC 8252), as the authorization server does. */
function sameRedirect(requested: string, registered: string): boolean {
  if (requested === registered) return true;
  try {
    const a = new URL(requested);
    const b = new URL(registered);
    const loopback = ["localhost", "127.0.0.1", "[::1]"];
    return (
      a.protocol === "http:" &&
      loopback.includes(a.hostname) &&
      a.hostname === b.hostname &&
      a.pathname === b.pathname
    );
  } catch {
    return false;
  }
}

/**
 * What the consent screen shows: the client as registered (never the request's own claims about it),
 * where it will send the person back to, and the workspaces the grant can be bound to.
 */
export async function consentContext(
  db: Database,
  userId: string,
  input: { clientId: string; redirectUri?: string | undefined },
) {
  const [client] = await db
    .select({
      clientId: oauthClient.clientId,
      name: oauthClient.name,
      uri: oauthClient.uri,
      redirectUris: oauthClient.redirectUris,
      disabled: oauthClient.disabled,
    })
    .from(oauthClient)
    .where(eq(oauthClient.clientId, input.clientId))
    .limit(1);
  if (!client || client.disabled) throw notFound("application");
  const redirect =
    (input.redirectUri && client.redirectUris.find((r) => sameRedirect(input.redirectUri ?? "", r))
      ? input.redirectUri
      : undefined) ?? client.redirectUris[0];
  const workspaces = await db
    .select({
      id: organization.id,
      name: organization.name,
      role: member.role,
      aiAccessEnabled: workspaceSettings.aiAccessEnabled,
      aiWriteEnabled: workspaceSettings.aiWriteEnabled,
      aiMemoryEnabled: workspaceSettings.aiMemoryEnabled,
      aiMemoryDefault: workspaceSettings.aiMemoryDefault,
      personalMemoryEnabled: memberSettings.aiMemoryEnabled,
    })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .leftJoin(workspaceSettings, eq(workspaceSettings.organizationId, member.organizationId))
    .leftJoin(
      memberSettings,
      and(eq(memberSettings.organizationId, member.organizationId), eq(memberSettings.userId, member.userId)),
    )
    .where(eq(member.userId, userId))
    .orderBy(organization.name);
  return {
    client: {
      id: client.clientId,
      name: client.name ?? "An unnamed application",
      uri: client.uri,
      redirectHost: hostOf(redirect),
    },
    workspaces: workspaces.map((w) => ({
      id: w.id,
      name: w.name,
      role: w.role,
      aiAccessEnabled: w.aiAccessEnabled ?? true,
      aiWriteEnabled: w.aiWriteEnabled ?? false,
      /** Whether an AI client could write memory here: the workspace allows it and the person turned it on (or the workspace default is on). */
      aiMemoryEnabled:
        (w.aiMemoryEnabled ?? true) && (w.personalMemoryEnabled ?? (w.aiMemoryDefault ?? "ask") === "on"),
    })),
  };
}
