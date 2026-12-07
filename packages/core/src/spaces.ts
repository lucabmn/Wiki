import type { Database } from "@octavo/db";
import {
  type AccessLevel,
  type DefaultAccess,
  page,
  type SpaceAiAccess,
  type SpaceColor,
  type SubjectType,
  space,
  spaceGrant,
} from "@octavo/db/schema";
import { createId } from "@paralleldrive/cuid2";
import { and, asc, eq, type SQL, sql } from "drizzle-orm";
import {
  aiHiddenError,
  asPerson,
  assert,
  canCreateSpace,
  canManageSpace,
  effectiveSpaceAccess,
  grantLevelSql,
  LEGACY_ROLE,
  legacyVisibility,
  levelOf,
  pageVisibleCondition,
  readableSpaceCondition,
  type SpaceRole,
  spaceAccessFor,
  spaceCapabilities,
} from "./access.ts";
import { appendAudit, type AuditEntry, type RequestMeta } from "./audit.ts";
import { changeTypeOf, recordChange } from "./changes.ts";
import type { ErrorReason } from "./error-reasons.ts";
import { forbidden, invalid, notFound } from "./errors.ts";
import { assertSubjects, describeSubjects, type Subject, type SubjectView } from "./groups.ts";
import { hasScope, type Principal } from "./principal.ts";
import { slugify, uniqueSlug } from "./slug.ts";

/** Audit entry plus the matching change event for connected AI platforms. */
async function auditSpace(db: Database, principal: Principal, entry: AuditEntry, meta?: RequestMeta) {
  await appendAudit(db, principal, entry, meta);
  const type = changeTypeOf(entry.action);
  if (type && entry.target)
    await recordChange(db, principal, { type, space: { id: entry.target.id, kind: "standard" } });
}

export type Space = typeof space.$inferSelect;
export type SpaceWithAccess = Space & {
  /** The caller's level here. */
  access: AccessLevel;
  /** The same as a role name of the first API version. */
  role: SpaceRole;
  /** First API version: `private` when members have no default access. */
  visibility: "workspace" | "private";
  canComment: boolean;
  canEdit: boolean;
  canManage: boolean;
  /** Pages the caller can see. */
  pageCount: number;
};
/** @deprecated Use SpaceWithAccess. */
export type SpaceWithRole = SpaceWithAccess;

const RESERVED_SLUGS = new Set(["new", "settings", "trash"]);

/** Spaces matching `where` with the caller's level and visible page count, in one query; invisible ones dropped. */
async function spacesWithAccess(
  db: Database,
  principal: Principal,
  where: SQL | undefined,
  order: SQL[] = [],
): Promise<SpaceWithAccess[]> {
  const pageCount = sql<number>`(select count(*) from ${page} where ${page}.${sql.identifier("space_id")} = ${space}.${sql.identifier("id")} and ${page}.${sql.identifier("deleted_at")} is null${
    pageVisibleCondition(principal) ? sql` and ${pageVisibleCondition(principal)}` : sql``
  })`;
  const rows = await db
    .select({ space, grant: grantLevelSql(principal), pageCount: pageCount.mapWith(Number) })
    .from(space)
    .where(where)
    .orderBy(...order);
  return rows.flatMap((r) => {
    const level = effectiveSpaceAccess(principal, r.space, r.grant ?? null);
    return level
      ? [
          {
            ...r.space,
            ...spaceCapabilities(level, principal, r.space.kind),
            visibility: legacyVisibility(r.space.defaultAccess),
            pageCount: r.pageCount,
          },
        ]
      : [];
  });
}

/** Spaces the caller can see: their private space first (when it exists), then alphabetical. */
export async function listSpaces(db: Database, principal: Principal): Promise<SpaceWithAccess[]> {
  if (!hasScope(principal, "wiki:read") && !hasScope(principal, "notes")) return [];
  return spacesWithAccess(db, principal, readableSpaceCondition(principal), [
    sql`${space.kind} = 'personal' desc`,
    asc(space.name),
  ]);
}

export const PERSONAL_SPACE = { name: "My notes", icon: "Lock", color: "plum" } as const;

/**
 * The caller's private space in this workspace, created on first use. Needs the `notes` scope: without
 * it the private space does not exist for the caller.
 */
export async function ensurePersonalSpace(db: Database, principal: Principal): Promise<SpaceWithAccess> {
  if (!hasScope(principal, "notes")) throw notFound("private_space");
  const mine = and(
    eq(space.organizationId, principal.organizationId),
    eq(space.kind, "personal"),
    eq(space.ownerId, principal.userId),
  );
  let [row] = await spacesWithAccess(db, principal, mine);
  if (!row) {
    // Two first requests at once: the partial unique index keeps one, the other reads it back.
    await db
      .insert(space)
      .values({
        organizationId: principal.organizationId,
        name: PERSONAL_SPACE.name,
        slug: `private-${createId().slice(0, 10)}`,
        icon: PERSONAL_SPACE.icon,
        color: PERSONAL_SPACE.color,
        defaultAccess: "none",
        kind: "personal",
        ownerId: principal.userId,
        createdBy: principal.userId,
      })
      .onConflictDoNothing();
    [row] = await spacesWithAccess(db, principal, mine);
  }
  if (!row) throw new Error("Private space could not be created");
  return row;
}

const PERSONAL_LOCKED = "Your private space cannot be renamed, shared, archived or given members.";

export type SpaceRef = { id: string } | { slug: string };

export async function getSpace(db: Database, principal: Principal, ref: SpaceRef): Promise<SpaceWithAccess> {
  const where = and(
    eq(space.organizationId, principal.organizationId),
    "id" in ref ? eq(space.id, ref.id) : eq(space.slug, ref.slug),
  );
  const [result] = await spacesWithAccess(db, principal, where);
  if (result) return result;
  if (principal.via !== "session") {
    // The person can open it in Octavo: tell the AI why it cannot.
    const [asThem] = await spacesWithAccess(db, asPerson(principal), where);
    if (asThem?.kind === "standard") throw aiHiddenError(asThem);
  }
  throw notFound("space");
}

export type SpaceInput = {
  name: string;
  slug?: string;
  description?: string | null;
  icon?: string;
  color?: SpaceColor;
  /** What every workspace member may do; `none` means grants only. Default `edit`. */
  defaultAccess?: DefaultAccess;
  /** Default: `off` for spaces without default access, otherwise `inherit`. */
  aiAccess?: SpaceAiAccess;
  /** First API version: `private` = default access `none`, `workspace` = `edit`. */
  visibility?: "workspace" | "private";
};

const defaultAccessOf = (input: Partial<SpaceInput>): DefaultAccess | undefined =>
  input.defaultAccess ??
  (input.visibility === "private" ? "none" : input.visibility === "workspace" ? "edit" : undefined);

/** AI clients never change who may see what. */
const assertSessionForAccess = (principal: Principal) =>
  assert(principal.via === "session", "api.browser_only", "Change who has access in Octavo in your browser.");

export async function createSpace(db: Database, principal: Principal, input: SpaceInput, meta?: RequestMeta) {
  assert(canCreateSpace(principal), "space.create_not_allowed", "Only editors and admins can create spaces.");
  const name = input.name.trim();
  if (!name) throw invalid("space.name_missing", "A space needs a name.");
  const defaultAccess = defaultAccessOf(input) ?? "edit";
  const aiAccess = input.aiAccess ?? (defaultAccess === "none" ? "off" : "inherit");
  // AI clients may create spaces, but the AI setting is for people to choose.
  if (input.aiAccess !== undefined) assertSessionForAccess(principal);
  const base = slugify(input.slug ?? name, "space");
  const slug = await uniqueSlug(RESERVED_SLUGS.has(base) ? `${base}-space` : base, async (candidate) => {
    const rows = await db
      .select({ id: space.id })
      .from(space)
      .where(and(eq(space.organizationId, principal.organizationId), eq(space.slug, candidate)))
      .limit(1);
    return rows.length > 0;
  });
  const [created] = await db
    .insert(space)
    .values({
      organizationId: principal.organizationId,
      name,
      slug,
      description: input.description ?? null,
      icon: input.icon ?? "BookOpen",
      color: input.color ?? "sky",
      defaultAccess,
      aiAccess,
      createdBy: principal.userId,
    })
    .returning();
  if (!created) throw new Error("Space insert returned no row");
  // The creator manages the space, which matters when members have no default access.
  await db.insert(spaceGrant).values({
    spaceId: created.id,
    subjectType: "user",
    subjectId: principal.userId,
    level: "manage",
    createdBy: principal.userId,
  });
  await auditSpace(
    db,
    principal,
    {
      action: "space.create",
      target: { type: "space", id: created.id, label: name },
      metadata: { defaultAccess, aiAccess },
    },
    meta,
  );
  return getSpace(db, principal, { id: created.id });
}

/** A standard space the caller manages. */
async function managedSpace(
  db: Database,
  principal: Principal,
  spaceId: string,
  reason: ErrorReason,
  message: string,
) {
  const access = await spaceAccessFor(db, principal, spaceId);
  if (!access?.level) throw notFound("space");
  if (access.space.kind === "personal") throw forbidden("space.personal_locked", PERSONAL_LOCKED);
  assert(canManageSpace(access.level, principal), reason, message);
  return access.space;
}

export async function updateSpace(
  db: Database,
  principal: Principal,
  spaceId: string,
  input: Partial<SpaceInput>,
  meta?: RequestMeta,
) {
  const current = await managedSpace(
    db,
    principal,
    spaceId,
    "space.manager_only",
    "Only space managers can change this space.",
  );
  const defaultAccess = defaultAccessOf(input);
  const accessChange =
    (defaultAccess !== undefined && defaultAccess !== current.defaultAccess) ||
    (input.aiAccess !== undefined && input.aiAccess !== current.aiAccess);
  if (accessChange) assertSessionForAccess(principal);
  const values = {
    ...(input.name !== undefined ? { name: input.name.trim() } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.icon !== undefined ? { icon: input.icon } : {}),
    ...(input.color !== undefined ? { color: input.color } : {}),
    ...(defaultAccess !== undefined ? { defaultAccess } : {}),
    ...(input.aiAccess !== undefined ? { aiAccess: input.aiAccess } : {}),
  };
  if (Object.keys(values).length) await db.update(space).set(values).where(eq(space.id, spaceId));
  await auditSpace(
    db,
    principal,
    {
      action: accessChange ? "space.access_update" : "space.update",
      target: { type: "space", id: spaceId, label: current.name },
      metadata: values,
    },
    meta,
  );
  return getSpace(db, principal, { id: spaceId });
}

export async function archiveSpace(db: Database, principal: Principal, spaceId: string, meta?: RequestMeta) {
  const current = await managedSpace(
    db,
    principal,
    spaceId,
    "space.manager_only",
    "Only space managers can archive this space.",
  );
  await db.update(space).set({ archivedAt: new Date() }).where(eq(space.id, spaceId));
  await auditSpace(
    db,
    principal,
    { action: "space.archive", target: { type: "space", id: spaceId, label: current.name } },
    meta,
  );
}

// ---------------------------------------------------------------------------
// Access: default, AI setting and grants
// ---------------------------------------------------------------------------

export type SpaceGrantView = SubjectView & { level: AccessLevel; createdAt: Date };

export type SpaceAccessSettings = {
  spaceId: string;
  defaultAccess: DefaultAccess;
  aiAccess: SpaceAiAccess;
  grants: SpaceGrantView[];
};

async function grantsOf(db: Database, organizationId: string, spaceId: string): Promise<SpaceGrantView[]> {
  const rows = await db
    .select({
      type: spaceGrant.subjectType,
      id: spaceGrant.subjectId,
      level: spaceGrant.level,
      createdAt: spaceGrant.createdAt,
    })
    .from(spaceGrant)
    .where(eq(spaceGrant.spaceId, spaceId));
  const described = await describeSubjects(db, organizationId, rows);
  return described.sort((a, b) =>
    a.type === b.type ? a.name.localeCompare(b.name) : a.type === "group" ? -1 : 1,
  );
}

/** Who has access to a space and how; space managers only. */
export async function getSpaceAccess(
  db: Database,
  principal: Principal,
  spaceId: string,
): Promise<SpaceAccessSettings> {
  const current = await managedSpace(
    db,
    principal,
    spaceId,
    "space.manager_only",
    "Only space managers can see who has access.",
  );
  return {
    spaceId,
    defaultAccess: current.defaultAccess,
    aiAccess: current.aiAccess,
    grants: await grantsOf(db, principal.organizationId, spaceId),
  };
}

/** Adds, changes or (level null) removes one grant. Old role names are accepted for the level. */
export async function setSpaceGrant(
  db: Database,
  principal: Principal,
  spaceId: string,
  input: { subjectType: SubjectType; subjectId: string; level: AccessLevel | SpaceRole | null },
  meta?: RequestMeta,
) {
  assertSessionForAccess(principal);
  const current = await managedSpace(
    db,
    principal,
    spaceId,
    "space.manager_only",
    "Only space managers can change who has access.",
  );
  const subject: Subject = { type: input.subjectType, id: input.subjectId };
  const where = and(
    eq(spaceGrant.spaceId, spaceId),
    eq(spaceGrant.subjectType, subject.type),
    eq(spaceGrant.subjectId, subject.id),
  );
  const level = input.level === null ? null : levelOf(input.level);
  if (level === null) {
    await db.delete(spaceGrant).where(where);
  } else {
    await assertSubjects(db, principal.organizationId, [subject]);
    await db
      .insert(spaceGrant)
      .values({
        spaceId,
        subjectType: subject.type,
        subjectId: subject.id,
        level,
        createdBy: principal.userId,
      })
      .onConflictDoUpdate({
        target: [spaceGrant.spaceId, spaceGrant.subjectType, spaceGrant.subjectId],
        set: { level },
      });
  }
  await auditSpace(
    db,
    principal,
    {
      action: level ? "space.grant_set" : "space.grant_remove",
      target: { type: "space", id: spaceId, label: current.name },
      metadata: { subjectType: subject.type, subjectId: subject.id, level },
    },
    meta,
  );
  return getSpaceAccess(db, principal, spaceId);
}

// First API version: explicit members are the people with a grant.

export async function listSpaceMembers(db: Database, principal: Principal, spaceId: string) {
  const access = await spaceAccessFor(db, principal, spaceId);
  if (!access?.level) throw notFound("space");
  const grants = await grantsOf(db, principal.organizationId, spaceId);
  return grants
    .filter((g) => g.type === "user")
    .map((g) => ({
      userId: g.id,
      name: g.name,
      email: g.email ?? "",
      image: g.image,
      role: LEGACY_ROLE[g.level],
      level: g.level,
    }));
}

export async function setSpaceMember(
  db: Database,
  principal: Principal,
  spaceId: string,
  input: { userId: string; role: SpaceRole | AccessLevel | null },
  meta?: RequestMeta,
) {
  await setSpaceGrant(
    db,
    principal,
    spaceId,
    { subjectType: "user", subjectId: input.userId, level: input.role },
    meta,
  );
}
