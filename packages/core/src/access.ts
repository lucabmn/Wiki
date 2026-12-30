import type { Database } from "@octavo/db";
import {
  type AccessLevel,
  type DefaultAccess,
  memberSettings,
  page,
  pageRestriction,
  type PageRestrictionKind,
  space,
  type SpaceAiAccess,
  spaceGrant,
  type SpaceKind,
  userGroupMember,
  workspaceSettings,
} from "@octavo/db/schema";
import { and, eq, inArray, isNotNull, isNull, ne, or, type SQL, sql } from "drizzle-orm";
import type { ErrorReason } from "./error-reasons.ts";
import { DomainError, forbidden } from "./errors.ts";
import {
  hasScope,
  type Principal,
  type WorkspacePolicy,
  type WorkspaceRole,
  workspacePolicy,
} from "./principal.ts";

export type { AccessLevel, DefaultAccess, SpaceAiAccess };

/*
 * Who may do what, in one place. Space level: the highest of the space default and every grant that applies
 * to the person (directly or through a group), capped by the workspace role. Page restrictions then narrow
 * viewing and editing for a page and its subpages. AI clients (API keys, OAuth) are further limited by the
 * space's AI setting and the credential's space list. The SQL helpers below and the in-memory functions
 * implement the same rules; every read path in core goes through them.
 */

const RANK: Record<AccessLevel, number> = { read: 1, comment: 2, edit: 3, manage: 4 };
const LEVELS: AccessLevel[] = ["read", "comment", "edit", "manage"];

export const atLeast = (level: AccessLevel | null, min: AccessLevel): boolean =>
  level !== null && RANK[level] >= RANK[min];

const higher = (a: AccessLevel | null, b: AccessLevel | null): AccessLevel | null =>
  !a ? b : !b ? a : RANK[a] >= RANK[b] ? a : b;

const lower = (a: AccessLevel, b: AccessLevel): AccessLevel => (RANK[a] <= RANK[b] ? a : b);

/** The most a workspace role allows in any space (owners: everything, see `effectiveSpaceAccess`). */
const ROLE_CAP: Record<WorkspaceRole, AccessLevel> = {
  owner: "manage",
  admin: "manage",
  editor: "manage",
  viewer: "comment",
};

/** Role names of the first API version, still accepted and returned next to the levels. */
export type SpaceRole = "viewer" | "editor" | "manager";
export const LEGACY_ROLE: Record<AccessLevel, SpaceRole> = {
  read: "viewer",
  comment: "viewer",
  edit: "editor",
  manage: "manager",
};
const FROM_ROLE: Record<SpaceRole, AccessLevel> = { viewer: "read", editor: "edit", manager: "manage" };
export const levelOf = (value: AccessLevel | SpaceRole): AccessLevel =>
  value in FROM_ROLE ? FROM_ROLE[value as SpaceRole] : (value as AccessLevel);
/** `private` in the first API version: members only. */
export const legacyVisibility = (defaultAccess: DefaultAccess) =>
  defaultAccess === "none" ? ("private" as const) : ("workspace" as const);

export type SpaceAccessTarget = {
  id: string;
  organizationId: string;
  kind: SpaceKind;
  ownerId: string | null;
  defaultAccess: DefaultAccess;
  aiAccess: SpaceAiAccess;
};

/** Whether an AI caller may see this shared space at all (space AI setting and the credential's space list). */
export function aiMaySee(principal: Principal, target: Pick<SpaceAccessTarget, "id" | "aiAccess">): boolean {
  if (principal.via === "session") return true;
  if (target.aiAccess === "off") return false;
  return !principal.spaceIds || principal.spaceIds.includes(target.id);
}

/**
 * The caller's level in one space, or null when the space is invisible to them.
 * - other tenant: never
 * - personal: its owner only (as `edit`, so nobody can share, rename or archive it), and only with the
 *   `notes` scope. Workspace owners and admins have no access.
 * - shared spaces need the `wiki:read` scope, and AI callers the space's and the credential's consent
 * - workspace owners manage every shared space; everyone else gets max(default, grants), viewers at most
 *   `comment`. Admins have no implicit access.
 */
export function effectiveSpaceAccess(
  principal: Principal,
  target: SpaceAccessTarget,
  grant: AccessLevel | null,
): AccessLevel | null {
  if (target.organizationId !== principal.organizationId) return null;
  if (target.kind === "personal") {
    return target.ownerId === principal.userId && hasScope(principal, "notes") ? "edit" : null;
  }
  if (!hasScope(principal, "wiki:read") || !aiMaySee(principal, target)) return null;
  if (principal.role === "owner") return "manage";
  const level = higher(target.defaultAccess === "none" ? null : target.defaultAccess, grant);
  return level && lower(level, ROLE_CAP[principal.role]);
}

const canWrite = (principal: Principal) => hasScope(principal, "wiki:write");

export const canReadSpace = (level: AccessLevel | null): boolean => level !== null;

/**
 * Editing pages. In the shared wiki this needs the `wiki:write` scope; in one's own private space the level
 * already implies the `notes` scope. AI callers additionally pass `assertAiMayWrite`.
 */
export function canEditPages(
  level: AccessLevel | null,
  principal: Principal,
  kind: SpaceKind = "standard",
): boolean {
  return atLeast(level, "edit") && (kind === "personal" || canWrite(principal));
}

/** Space settings, grants, archiving and page restrictions. */
export function canManageSpace(level: AccessLevel | null, principal: Principal): boolean {
  return level === "manage" && canWrite(principal);
}

/** Comments are a write, so they need the write scope too. */
export function canComment(level: AccessLevel | null, principal: Principal): boolean {
  return atLeast(level, "comment") && canWrite(principal);
}

export function canCreateSpace(principal: Principal): boolean {
  return principal.role !== "viewer" && canWrite(principal);
}

/** Members, groups, SSO, integrations, API keys, audit log. Never available to AI clients. */
export function canManageWorkspace(principal: Principal): boolean {
  return (principal.role === "owner" || principal.role === "admin") && principal.via === "session";
}

/** What the caller may do in a space, for API outputs. */
export function spaceCapabilities(level: AccessLevel, principal: Principal, kind: SpaceKind) {
  return {
    access: level,
    role: LEGACY_ROLE[level],
    canComment: canComment(level, principal),
    canEdit: canEditPages(level, principal, kind),
    canManage: kind === "standard" && canManageSpace(level, principal),
  };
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
  spaceReadOnly:
    "AI assistants may read this space but not change it. A space manager chose this in Octavo under the space's settings (AI access). Other spaces may still allow changes.",
  memoryOffWorkspace:
    'AI memory is turned off for this workspace, so AI assistants cannot write to private notes and memory entries are hidden from them. A workspace owner or admin can turn on "AI memory" in Octavo under Settings > Integrations. Other private notes can still be read.',
  memoryOffPerson:
    "The person turned AI memory off for themselves, so AI assistants cannot write to their private notes and their memory entries are hidden from them. They can turn it back on in Octavo under Settings > Profile > AI memory. Other private notes can still be read.",
  memoryUndecided:
    "Nothing was stored: the person has not turned on AI memory in Octavo yet. Ask them whether they want you to remember things across conversations; if yes, they turn it on in Octavo under Memory (or Settings > Profile > AI memory).",
} as const;

export type AiWriteDenial = keyof typeof AI_WRITE_DENIED;

/** Why a space the person can open in Octavo does not exist for this AI caller. */
export const AI_HIDDEN = {
  spaceAiOff:
    "AI access to this space is turned off in Octavo, so AI assistants cannot read or change it. The person can still open it in Octavo; a space manager can change this in the space's settings.",
  credentialSpaces:
    "This connection is limited to other spaces. The person can allow more spaces for it in Octavo under Settings > Integrations.",
} as const;

export const AI_REVIEW_REQUIRED =
  "In this workspace, AI changes to shared pages need the person's approval. Send the change as a proposal (POST /api/v1/proposals, or the MCP tools create_page and update_page, which do this for you); it waits in their Octavo Inbox.";

/** Skills steer every colleague's AI, so AI never changes them on its own, whatever the workspace allows. */
export const AI_SKILL_REVIEW =
  "This page is a skill that every connected AI follows, so AI changes to it need the person's approval. Send the change as a proposal (POST /api/v1/proposals, or the MCP tool update_page, which does this for you); it waits in their Octavo Inbox.";

/** A space kind alone (the workspace switches), or a space with its own AI setting. */
export type AiWriteTarget = SpaceKind | { kind: SpaceKind; aiAccess?: SpaceAiAccess | null };
const targetOf = (t: AiWriteTarget) => (typeof t === "string" ? { kind: t, aiAccess: null } : t);

/**
 * AI page changes in the shared wiki go through the Inbox instead of being applied directly: when the
 * workspace wants it, or always in a space set to `propose`.
 */
export function aiWriteNeedsReview(
  principal: Principal,
  policy: WorkspacePolicy,
  target: AiWriteTarget,
): boolean {
  const { kind, aiAccess } = targetOf(target);
  return (
    principal.via !== "session" && kind === "standard" && (policy.aiWriteReview || aiAccess === "propose")
  );
}

/** The reason an AI caller may not write into this space (or area), or null when it may. */
export function aiWriteDenial(
  principal: Principal,
  policy: WorkspacePolicy,
  target: AiWriteTarget,
): AiWriteDenial | null {
  if (principal.via === "session") return null;
  const { kind, aiAccess } = targetOf(target);
  if (kind === "personal") {
    if (!policy.aiMemoryEnabled) return "memoryOffWorkspace";
    if (policy.personalMemoryEnabled) return null;
    // Older callers may not know the choice; without one, off means the person turned it off.
    return policy.personalMemoryChoice === "undecided" ? "memoryUndecided" : "memoryOffPerson";
  }
  if (!canWrite(principal)) return "readOnly";
  if (!policy.aiWriteEnabled) return "aiWriteOff";
  if (aiAccess === "read" || aiAccess === "off") return "spaceReadOnly";
  return null;
}

/** How an AI caller's page writes land in a space: applied, as a proposal, or not at all. */
export function aiWriteMode(
  principal: Principal,
  policy: WorkspacePolicy,
  target: AiWriteTarget,
): "direct" | "proposal" | "none" {
  if (aiWriteDenial(principal, policy, target)) return "none";
  return aiWriteNeedsReview(principal, policy, target) ? "proposal" : "direct";
}

/** Workspace and space switches for AI writes. Sessions pass without a query. */
export async function assertAiMayWrite(
  db: Database,
  principal: Principal,
  target: AiWriteTarget,
): Promise<void> {
  if (principal.via === "session") return;
  const policy = await workspacePolicy(db, principal);
  const reason = aiWriteDenial(principal, policy, target);
  if (reason) throw new DomainError("FORBIDDEN", AI_WRITE_DENIED[reason], { reason }, "ai.write_denied");
  if (aiWriteNeedsReview(principal, policy, target)) {
    throw new DomainError(
      "FORBIDDEN",
      AI_REVIEW_REQUIRED,
      { reason: "reviewRequired" },
      "ai.review_required",
    );
  }
}

export function assert(condition: boolean, reason: ErrorReason, message: string): asserts condition {
  if (!condition) throw forbidden(reason, message);
}

// ---------------------------------------------------------------------------
// SQL: spaces
// ---------------------------------------------------------------------------

/** A grant or restriction row (its subject type and id columns) names the caller or one of their groups. */
/**
 * Drizzle leaves columns unqualified in single-table selects, where `"id"` inside a subquery would bind
 * to the subquery's table. These helpers go into subqueries, so they name the outer table explicitly.
 */
const SPACE_ID = sql`${space}.${sql.identifier("id")}`;
const PAGE_ID = sql`${page}.${sql.identifier("id")}`;

function namesCaller(principal: Principal, type: unknown, id: unknown): SQL {
  return sql`((${type} = 'user' and ${id} = ${principal.userId}) or (${type} = 'group' and ${id} in (select ${userGroupMember.groupId} from ${userGroupMember} where ${userGroupMember.userId} = ${principal.userId})))`;
}

/** The caller's highest grant in the outer query's `space` row, or null. */
export function grantLevelSql(principal: Principal): SQL<AccessLevel | null> {
  const rank = sql`case ${spaceGrant.level} when 'read' then 1 when 'comment' then 2 when 'edit' then 3 when 'manage' then 4 end`;
  return sql<AccessLevel | null>`(select (array['read','comment','edit','manage'])[max(${rank})] from ${spaceGrant} where ${spaceGrant.spaceId} = ${SPACE_ID} and ${namesCaller(principal, spaceGrant.subjectType, spaceGrant.subjectId)})`;
}

/** AI callers: the space's AI setting and the credential's space list. Undefined for sessions. */
function aiSpaceCondition(principal: Principal): SQL | undefined {
  if (principal.via === "session") return undefined;
  const listed = principal.spaceIds
    ? principal.spaceIds.length
      ? inArray(space.id, [...principal.spaceIds])
      : sql`false`
    : undefined;
  return and(ne(space.aiAccess, "off"), listed);
}

/**
 * Which spaces the caller can read, as SQL over `space`: shared spaces with default access or a grant for
 * them (owners: all), narrowed for AI callers, and their own personal space with the `notes` scope.
 * Personal spaces of others never match, whatever the caller's role.
 */
export function readableSpaceCondition(principal: Principal): SQL {
  const shared = hasScope(principal, "wiki:read")
    ? and(
        eq(space.kind, "standard"),
        aiSpaceCondition(principal),
        principal.role === "owner"
          ? undefined
          : or(
              ne(space.defaultAccess, "none"),
              sql`exists (select 1 from ${spaceGrant} where ${spaceGrant.spaceId} = ${SPACE_ID} and ${namesCaller(principal, spaceGrant.subjectType, spaceGrant.subjectId)})`,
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
  ) as SQL;
}

/** Space ids the principal can read. */
export async function accessibleSpaceIds(db: Database, principal: Principal): Promise<string[]> {
  if (!hasScope(principal, "wiki:read") && !hasScope(principal, "notes")) return [];
  const rows = await db.select({ id: space.id }).from(space).where(readableSpaceCondition(principal));
  return rows.map((r) => r.id);
}

export type SpaceRow = typeof space.$inferSelect;

/** Loads a space and the caller's level in it; the level is null when the space is invisible. */
export async function spaceAccessFor(
  db: Database,
  principal: Principal,
  spaceId: string,
): Promise<{ level: AccessLevel | null; space: SpaceRow } | null> {
  const [row] = await db
    .select({ space, grant: grantLevelSql(principal) })
    .from(space)
    .where(and(eq(space.id, spaceId), eq(space.organizationId, principal.organizationId)))
    .limit(1);
  if (!row) return null;
  return { space: row.space, level: effectiveSpaceAccess(principal, row.space, row.grant ?? null) };
}

/** The same person in the app: no AI rules. Used to tell an AI caller why something is hidden from it. */
export const asPerson = (principal: Principal): Principal => ({
  ...principal,
  via: "session",
  spaceIds: null,
});

/** Why a shared space the person can open in Octavo does not exist for this AI caller. */
export function aiHiddenError(target: Pick<SpaceAccessTarget, "aiAccess">): DomainError {
  return target.aiAccess === "off"
    ? new DomainError("FORBIDDEN", AI_HIDDEN.spaceAiOff, { reason: "spaceAiOff" }, "ai.space_hidden")
    : new DomainError(
        "FORBIDDEN",
        AI_HIDDEN.credentialSpaces,
        { reason: "credentialSpaces" },
        "ai.space_hidden",
      );
}

// ---------------------------------------------------------------------------
// SQL: pages (restrictions)
// ---------------------------------------------------------------------------

/**
 * Ids of the pages whose `kind` restriction keeps the caller out: every restricted page that does not name
 * them (or one of their groups), with all its subpages. One uncorrelated subquery, evaluated once per
 * statement; without restrictions in the workspace it reads nothing but an empty index range.
 */
export function blockedPagesSql(principal: Principal, kind: PageRestrictionKind): SQL {
  const r = sql.raw("r");
  const r2 = sql.raw("r2");
  return sql`(with recursive blocked(id) as (
      select ${r}.page_id from ${pageRestriction} ${r}
      where ${r}.organization_id = ${principal.organizationId} and ${r}.kind = ${kind}
        and not exists (
          select 1 from ${pageRestriction} ${r2}
          where ${r2}.page_id = ${r}.page_id and ${r2}.kind = ${r}.kind
            and ${namesCaller(principal, sql`${r2}.subject_type`, sql`${r2}.subject_id`)}
        )
      union
      select p.id from ${page} p join blocked b on p.parent_id = b.id
    ) select id from blocked)`;
}

/** Every page under a view restriction, whoever it names, as a subquery of ids. */
export const anyViewRestrictedSql = (organizationId: string) => sql`(with recursive restricted(id) as (
    select r.page_id from ${pageRestriction} r where r.organization_id = ${organizationId} and r.kind = 'view'
    union
    select p.id from ${page} p join restricted x on p.parent_id = x.id
  ) select id from restricted)`;

/** Of `ids`, the pages under a view restriction (their own or inherited), whoever it names. */
export async function viewRestrictedIds(
  db: Database,
  organizationId: string,
  ids: string[],
): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db
    .select({ id: page.id })
    .from(page)
    .where(and(inArray(page.id, ids), sql`${page.id} in ${anyViewRestrictedSql(organizationId)}`));
  return new Set(rows.map((r) => r.id));
}

const PAGE_COLUMN = (name: string) => sql`${page}.${sql.identifier(name)}`;

/**
 * True when one of the caller's memory entries (the outer query's `page` row) is past its time: its own
 * `expires_at`, or retention (neither changed nor read by AI for the caller's months, capped by the
 * workspace's; pinned entries only by the workspace cap). The settings are uncorrelated subqueries,
 * evaluated once per statement. The retention job later moves such entries to the trash.
 */
export function memoryExpiredSql(principal: Principal): SQL<boolean> {
  const personal = sql`(select ms.memory_retention_months from ${memberSettings} ms where ms.organization_id = ${principal.organizationId} and ms.user_id = ${principal.userId})`;
  const cap = sql`(select ws.memory_retention_max_months from ${workspaceSettings} ws where ws.organization_id = ${principal.organizationId})`;
  const months = sql`case when ${PAGE_COLUMN("memory_pinned")} then ${cap} else least(${personal}, ${cap}) end`;
  const lastUse = sql`greatest(${PAGE_COLUMN("updated_at")}, ${PAGE_COLUMN("memory_read_at")})`;
  return sql<boolean>`(coalesce(${PAGE_COLUMN("expires_at")} <= now(), false) or coalesce(${lastUse} < now() - make_interval(months => ${months}), false))`;
}

/**
 * True when AI memory is on for the caller: the workspace switch, and the person's own choice or, while they
 * have not decided, the workspace default (`personalMemoryOn`). Uncorrelated subqueries, once per statement.
 */
export function memoryOnSql(principal: Principal): SQL<boolean> {
  const ws = (column: string) =>
    sql`(select ws.${sql.identifier(column)} from ${workspaceSettings} ws where ws.organization_id = ${principal.organizationId})`;
  const choice = sql`(select ms.ai_memory_enabled from ${memberSettings} ms where ms.organization_id = ${principal.organizationId} and ms.user_id = ${principal.userId})`;
  return sql<boolean>`(coalesce(${ws("ai_memory_enabled")}, true) and coalesce(${choice}, ${ws("ai_memory_default")} = 'on', false))`;
}

/**
 * AI callers: memory entries do not exist while AI memory is off for the person (workspace switch, their
 * choice, or undecided with the default `ask`), nor the ones they hid from AI or that are past their time.
 * Other private notes follow the `notes` scope. Undefined for the person in the app, who sees everything.
 */
export function aiMemoryVisibleCondition(principal: Principal): SQL | undefined {
  if (principal.via === "session") return undefined;
  return sql`not (${PAGE_COLUMN("is_memory")} and (not ${memoryOnSql(principal)} or ${PAGE_COLUMN("hidden_from_ai")} or ${memoryExpiredSql(principal)}))`;
}

/**
 * View restrictions on the outer query's `page` row (workspace owners pass every restriction), and for AI
 * callers the memory entries hidden from them.
 */
export function pageVisibleCondition(principal: Principal): SQL | undefined {
  const restrictions =
    principal.role === "owner" ? undefined : sql`${PAGE_ID} not in ${blockedPagesSql(principal, "view")}`;
  return and(restrictions, aiMemoryVisibleCondition(principal));
}

/** True when an edit restriction keeps the caller from changing the outer query's `page` row. */
export function pageEditBlockedSql(principal: Principal): SQL<boolean> {
  if (principal.role === "owner") return sql<boolean>`false`;
  return sql<boolean>`(${PAGE_ID} in ${blockedPagesSql(principal, "edit")})`;
}

/**
 * Pages the caller can read, as SQL over `page` joined with `space`: a readable space and no view
 * restriction that keeps them out. Every page list, search lane and link lookup uses it.
 */
export function readablePageCondition(principal: Principal): SQL {
  return and(
    eq(page.organizationId, principal.organizationId),
    readableSpaceCondition(principal),
    pageVisibleCondition(principal),
  ) as SQL;
}

/** Of `ids`, the existing pages a view restriction hides from the caller (their spaces are not checked). */
export async function restrictedPageIds(
  db: Database,
  principal: Principal,
  ids: string[],
): Promise<Set<string>> {
  const condition = pageVisibleCondition(principal);
  if (!ids.length || !condition) return new Set();
  const rows = await db
    .select({ id: page.id })
    .from(page)
    .where(and(inArray(page.id, [...new Set(ids)]), sql`not (${condition})`));
  return new Set(rows.map((r) => r.id));
}

/** Pages with restrictions of their own (not inherited), among `ids`. */
export async function ownRestrictionIds(db: Database, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db
    .selectDistinct({ id: pageRestriction.pageId })
    .from(pageRestriction)
    .where(inArray(pageRestriction.pageId, [...new Set(ids)]));
  return new Set(rows.map((r) => r.id));
}

export type PageRow = typeof page.$inferSelect;

export type PageAccess = {
  page: PageRow;
  space: SpaceRow;
  level: AccessLevel;
  /** An edit restriction on the page or an ancestor leaves the caller out. */
  editBlocked: boolean;
};

/**
 * One query: a page the caller can read, its space, their level there and whether an edit restriction
 * applies. Null when the page is missing or invisible (other tenant, space, view restriction).
 * `trashed`: true for pages in the trash only, "any" for both.
 */
export async function pageAccessFor(
  db: Database,
  principal: Principal,
  pageId: string,
  options: { trashed?: boolean | "any"; columns?: Record<string, SQL> } = {},
): Promise<(PageAccess & { extra: Record<string, unknown> }) | null> {
  const trashed =
    options.trashed === "any"
      ? undefined
      : options.trashed
        ? isNotNull(page.deletedAt)
        : isNull(page.deletedAt);
  const [row] = await db
    .select({
      page,
      space,
      grant: grantLevelSql(principal),
      editBlocked: pageEditBlockedSql(principal),
      ...options.columns,
    })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(
      and(
        eq(page.id, pageId),
        eq(page.organizationId, principal.organizationId),
        trashed,
        pageVisibleCondition(principal),
      ),
    )
    .limit(1);
  if (!row) return null;
  const level = effectiveSpaceAccess(principal, row.space, row.grant ?? null);
  if (!level) return null;
  const { page: p, space: s, grant: _g, editBlocked, ...extra } = row;
  return { page: p, space: s, level, editBlocked: Boolean(editBlocked), extra };
}

/** Editing one page: space level and scopes, and no edit restriction keeping the caller out. */
export function canEditPage(
  access: Pick<PageAccess, "level" | "space" | "editBlocked">,
  principal: Principal,
) {
  return canEditPages(access.level, principal, access.space.kind) && !access.editBlocked;
}

/**
 * Who may change a page's restrictions (in a browser session): space managers, and people allowed to edit
 * the page under an edit restriction on it or above it (`hasEditRestriction`).
 */
export function mayChangeRestrictions(
  access: Pick<PageAccess, "level" | "space" | "editBlocked">,
  principal: Principal,
  hasEditRestriction: boolean,
): boolean {
  if (principal.via !== "session" || access.space.kind !== "standard") return false;
  return canManageSpace(access.level, principal) || (hasEditRestriction && canEditPage(access, principal));
}

/** All levels, lowest first. */
export const ALL_LEVELS: ReadonlyArray<AccessLevel> = LEVELS;
