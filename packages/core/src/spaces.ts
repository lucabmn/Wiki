import type { Database } from "@octavo/db";
import { member, page, type SpaceColor, space, spaceMember, user } from "@octavo/db/schema";
import { createId } from "@paralleldrive/cuid2";
import { and, asc, eq, type SQL, sql } from "drizzle-orm";
import {
  assert,
  canCreateSpace,
  canManageSpace,
  effectiveSpaceRole,
  readableSpaceCondition,
  type SpaceRole,
  spaceRoleFor,
} from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { forbidden, invalid, notFound } from "./errors.ts";
import { hasScope, type Principal } from "./principal.ts";
import { slugify, uniqueSlug } from "./slug.ts";

export type Space = typeof space.$inferSelect;
export type SpaceWithRole = Space & { role: SpaceRole; pageCount: number };

const RESERVED_SLUGS = new Set(["new", "settings", "trash"]);

/** Spaces matching `where` with the caller's role and live page count, in one query; invisible ones dropped. */
async function spacesWithRoles(
  db: Database,
  principal: Principal,
  where: SQL | undefined,
  order: SQL[] = [],
): Promise<SpaceWithRole[]> {
  const pageCount = sql<number>`(select count(*) from ${page} where ${page.spaceId} = ${space.id} and ${page.deletedAt} is null)`;
  const rows = await db
    .select({ space, membership: spaceMember.role, pageCount: pageCount.mapWith(Number) })
    .from(space)
    .leftJoin(spaceMember, and(eq(spaceMember.spaceId, space.id), eq(spaceMember.userId, principal.userId)))
    .where(where)
    .orderBy(...order);
  return rows.flatMap((r) => {
    const role = effectiveSpaceRole(principal, r.space, r.membership ?? null);
    return role ? [{ ...r.space, role, pageCount: r.pageCount }] : [];
  });
}

/** Spaces the caller can see: their private space first (when it exists), then alphabetical. */
export async function listSpaces(db: Database, principal: Principal): Promise<SpaceWithRole[]> {
  if (!hasScope(principal, "wiki:read") && !hasScope(principal, "notes")) return [];
  return spacesWithRoles(db, principal, readableSpaceCondition(principal), [
    sql`${space.kind} = 'personal' desc`,
    asc(space.name),
  ]);
}

export const PERSONAL_SPACE = { name: "My notes", icon: "Lock", color: "plum" } as const;

/**
 * The caller's private space in this workspace, created on first use. Needs the `notes` scope: without
 * it the private space does not exist for the caller.
 */
export async function ensurePersonalSpace(db: Database, principal: Principal): Promise<SpaceWithRole> {
  if (!hasScope(principal, "notes")) throw notFound("Private space");
  const mine = and(
    eq(space.organizationId, principal.organizationId),
    eq(space.kind, "personal"),
    eq(space.ownerId, principal.userId),
  );
  let [row] = await spacesWithRoles(db, principal, mine);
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
        visibility: "private",
        kind: "personal",
        ownerId: principal.userId,
        createdBy: principal.userId,
      })
      .onConflictDoNothing();
    [row] = await spacesWithRoles(db, principal, mine);
  }
  if (!row) throw new Error("Private space could not be created");
  return row;
}

const PERSONAL_LOCKED = "Your private space cannot be renamed, shared, archived or given members.";

export type SpaceRef = { id: string } | { slug: string };

export async function getSpace(db: Database, principal: Principal, ref: SpaceRef): Promise<SpaceWithRole> {
  const [result] = await spacesWithRoles(
    db,
    principal,
    and(
      eq(space.organizationId, principal.organizationId),
      "id" in ref ? eq(space.id, ref.id) : eq(space.slug, ref.slug),
    ),
  );
  if (!result) throw notFound("Space");
  return result;
}

export type SpaceInput = {
  name: string;
  slug?: string;
  description?: string | null;
  icon?: string;
  color?: SpaceColor;
  visibility?: "workspace" | "private";
};

export async function createSpace(db: Database, principal: Principal, input: SpaceInput, meta?: RequestMeta) {
  assert(canCreateSpace(principal), "Only editors and admins can create spaces.");
  const name = input.name.trim();
  if (!name) throw invalid("A space needs a name.");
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
      visibility: input.visibility ?? "workspace",
      createdBy: principal.userId,
    })
    .returning();
  if (!created) throw new Error("Space insert returned no row");
  // The creator manages the space, which matters for private spaces.
  await db.insert(spaceMember).values({ spaceId: created.id, userId: principal.userId, role: "manager" });
  await appendAudit(
    db,
    principal,
    { action: "space.create", target: { type: "space", id: created.id, label: name } },
    meta,
  );
  return getSpace(db, principal, { id: created.id });
}

export async function updateSpace(
  db: Database,
  principal: Principal,
  spaceId: string,
  input: Partial<SpaceInput>,
  meta?: RequestMeta,
) {
  const access = await spaceRoleFor(db, principal, spaceId);
  if (!access?.role) throw notFound("Space");
  if (access.space.kind === "personal") throw forbidden(PERSONAL_LOCKED);
  assert(canManageSpace(access.role, principal), "Only space managers can change this space.");
  const values = {
    ...(input.name !== undefined ? { name: input.name.trim() } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.icon !== undefined ? { icon: input.icon } : {}),
    ...(input.color !== undefined ? { color: input.color } : {}),
    ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
  };
  if (Object.keys(values).length) await db.update(space).set(values).where(eq(space.id, spaceId));
  await appendAudit(
    db,
    principal,
    {
      action: input.visibility ? "space.visibility_change" : "space.update",
      target: { type: "space", id: spaceId, label: access.space.name },
      metadata: values,
    },
    meta,
  );
  return getSpace(db, principal, { id: spaceId });
}

export async function archiveSpace(db: Database, principal: Principal, spaceId: string, meta?: RequestMeta) {
  const access = await spaceRoleFor(db, principal, spaceId);
  if (!access?.role) throw notFound("Space");
  if (access.space.kind === "personal") throw forbidden(PERSONAL_LOCKED);
  assert(canManageSpace(access.role, principal), "Only space managers can archive this space.");
  await db.update(space).set({ archivedAt: new Date() }).where(eq(space.id, spaceId));
  await appendAudit(
    db,
    principal,
    { action: "space.archive", target: { type: "space", id: spaceId, label: access.space.name } },
    meta,
  );
}

export async function listSpaceMembers(db: Database, principal: Principal, spaceId: string) {
  const access = await spaceRoleFor(db, principal, spaceId);
  if (!access?.role) throw notFound("Space");
  return db
    .select({
      userId: user.id,
      name: user.name,
      email: user.email,
      image: user.image,
      role: spaceMember.role,
    })
    .from(spaceMember)
    .innerJoin(user, eq(user.id, spaceMember.userId))
    .where(eq(spaceMember.spaceId, spaceId))
    .orderBy(asc(user.name));
}

export async function setSpaceMember(
  db: Database,
  principal: Principal,
  spaceId: string,
  input: { userId: string; role: SpaceRole | null },
  meta?: RequestMeta,
) {
  const access = await spaceRoleFor(db, principal, spaceId);
  if (!access?.role) throw notFound("Space");
  if (access.space.kind === "personal") throw forbidden(PERSONAL_LOCKED);
  assert(canManageSpace(access.role, principal), "Only space managers can change members.");
  const [isMember] = await db
    .select({ id: member.id })
    .from(member)
    .where(and(eq(member.userId, input.userId), eq(member.organizationId, principal.organizationId)))
    .limit(1);
  if (!isMember) throw invalid("That person is not a member of this workspace.");
  if (input.role === null) {
    await db
      .delete(spaceMember)
      .where(and(eq(spaceMember.spaceId, spaceId), eq(spaceMember.userId, input.userId)));
  } else {
    await db
      .insert(spaceMember)
      .values({ spaceId, userId: input.userId, role: input.role })
      .onConflictDoUpdate({ target: [spaceMember.spaceId, spaceMember.userId], set: { role: input.role } });
  }
  await appendAudit(
    db,
    principal,
    {
      action: input.role ? "space.member_set" : "space.member_remove",
      target: { type: "space", id: spaceId, label: access.space.name },
      metadata: { userId: input.userId, role: input.role },
    },
    meta,
  );
}
