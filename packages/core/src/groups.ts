import type { Database } from "@octavo/db";
import {
  member,
  pageRestriction,
  type SubjectType,
  space,
  spaceGrant,
  user,
  userGroup,
  userGroupMember,
} from "@octavo/db/schema";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { assert, canManageWorkspace } from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { recordChange } from "./changes.ts";
import { conflict, invalid, notFound } from "./errors.ts";
import type { Principal } from "./principal.ts";

/*
 * Groups of people, for space grants and page restrictions. Owners and admins manage them in a browser
 * session; every member may list them (to pick a group when sharing). A later directory sync sets `source`
 * and `externalId`; groups from a sync are not edited here.
 */

export type Group = {
  id: string;
  name: string;
  description: string;
  source: string;
  externalId: string | null;
  memberCount: number;
  createdAt: Date;
  updatedAt: Date;
};

/** A person or group named in a grant or restriction, with what the UI shows for it. */
export type Subject = { type: SubjectType; id: string };
export type SubjectView = Subject & {
  name: string;
  email: string | null;
  image: string | null;
  /** Groups only. */
  memberCount: number | null;
};

const assertAdmin = (principal: Principal) =>
  assert(
    canManageWorkspace(principal),
    "access.admin_only",
    "Only workspace owners and admins can manage groups.",
  );

const assertSession = (principal: Principal) =>
  assert(principal.via === "session", "api.browser_only", "Groups are managed in Octavo in your browser.");

const NAME_MAX = 80;

const memberCount = sql<number>`(select count(*)::int from ${userGroupMember} where ${userGroupMember.groupId} = ${userGroup.id})`;

const groupColumns = {
  id: userGroup.id,
  name: userGroup.name,
  description: userGroup.description,
  source: userGroup.source,
  externalId: userGroup.externalId,
  memberCount,
  createdAt: userGroup.createdAt,
  updatedAt: userGroup.updatedAt,
};

export async function listGroups(db: Database, principal: Principal): Promise<Group[]> {
  assertSession(principal);
  return db
    .select(groupColumns)
    .from(userGroup)
    .where(eq(userGroup.organizationId, principal.organizationId))
    .orderBy(asc(sql`lower(${userGroup.name})`));
}

async function loadGroup(db: Database, principal: Principal, id: string): Promise<Group> {
  const [row] = await db
    .select(groupColumns)
    .from(userGroup)
    .where(and(eq(userGroup.id, id), eq(userGroup.organizationId, principal.organizationId)))
    .limit(1);
  if (!row) throw notFound("group");
  return row;
}

export const getGroup = (db: Database, principal: Principal, id: string) => {
  assertSession(principal);
  return loadGroup(db, principal, id);
};

function cleanName(name: string): string {
  const clean = name.replace(/\s+/g, " ").trim();
  if (!clean) throw invalid("group.name_missing", "A group needs a name.");
  if (clean.length > NAME_MAX) {
    throw invalid("group.name_too_long", `Group names can be at most ${NAME_MAX} characters.`, {
      max: NAME_MAX,
    });
  }
  return clean;
}

async function assertNameFree(db: Database, principal: Principal, name: string, exceptId?: string) {
  const [taken] = await db
    .select({ id: userGroup.id })
    .from(userGroup)
    .where(
      and(
        eq(userGroup.organizationId, principal.organizationId),
        sql`lower(${userGroup.name}) = ${name.toLowerCase()}`,
        exceptId ? sql`${userGroup.id} <> ${exceptId}` : undefined,
      ),
    )
    .limit(1);
  if (taken) throw conflict("group.name_taken", `A group named "${name}" already exists.`, { name });
}

export async function createGroup(
  db: Database,
  principal: Principal,
  input: { name: string; description?: string; memberIds?: string[] },
  meta?: RequestMeta,
): Promise<Group> {
  assertAdmin(principal);
  const name = cleanName(input.name);
  await assertNameFree(db, principal, name);
  const [row] = await db
    .insert(userGroup)
    .values({
      organizationId: principal.organizationId,
      name,
      description: (input.description ?? "").trim().slice(0, 500),
    })
    .returning({ id: userGroup.id });
  if (!row) throw new Error("Group insert returned no row");
  if (input.memberIds?.length) await addMembers(db, principal, row.id, input.memberIds);
  await appendAudit(
    db,
    principal,
    { action: "group.create", target: { type: "group", id: row.id, label: name } },
    meta,
  );
  return loadGroup(db, principal, row.id);
}

const isSynced = (group: Group) => group.source !== "octavo";

export async function updateGroup(
  db: Database,
  principal: Principal,
  id: string,
  input: { name?: string; description?: string },
  meta?: RequestMeta,
): Promise<Group> {
  assertAdmin(principal);
  const group = await loadGroup(db, principal, id);
  if (isSynced(group))
    throw invalid("group.synced", "This group comes from your directory; change it there.");
  const name = input.name === undefined ? undefined : cleanName(input.name);
  if (name !== undefined) await assertNameFree(db, principal, name, id);
  await db
    .update(userGroup)
    .set({
      ...(name !== undefined ? { name } : {}),
      ...(input.description !== undefined ? { description: input.description.trim().slice(0, 500) } : {}),
    })
    .where(eq(userGroup.id, id));
  await appendAudit(
    db,
    principal,
    { action: "group.update", target: { type: "group", id, label: name ?? group.name } },
    meta,
  );
  return loadGroup(db, principal, id);
}

/** Spaces where the group has a grant: their readers learn that access changed. */
async function announceAccessChange(db: Database, principal: Principal, groupId: string) {
  const rows = await db
    .select({ id: spaceGrant.spaceId })
    .from(spaceGrant)
    .innerJoin(space, eq(space.id, spaceGrant.spaceId))
    .where(and(eq(spaceGrant.subjectType, "group"), eq(spaceGrant.subjectId, groupId)));
  for (const r of rows) {
    await recordChange(db, principal, {
      type: "space.access_changed",
      space: { id: r.id, kind: "standard" },
    });
  }
}

/**
 * Deletes a group with its grants and its entries in page restrictions. Refused while the group is the only
 * entry of a page restriction: removing it would open the page to everyone in the space.
 */
export async function deleteGroup(db: Database, principal: Principal, id: string, meta?: RequestMeta) {
  assertAdmin(principal);
  const group = await loadGroup(db, principal, id);
  const [sole] = await db
    .execute<{ n: number }>(sql`
    select count(*)::int as n from ${pageRestriction} r
    where r.subject_type = 'group' and r.subject_id = ${id}
      and not exists (
        select 1 from ${pageRestriction} o
        where o.page_id = r.page_id and o.kind = r.kind and not (o.subject_type = 'group' and o.subject_id = ${id})
      )`)
    .then((r) => (r as unknown as { rows: { n: number }[] }).rows);
  if (sole && Number(sole.n) > 0) {
    throw conflict(
      "group.sole_restriction",
      `"${group.name}" is the only group or person allowed on ${sole.n === 1 ? "a restricted page" : `${sole.n} restricted pages`}. Change those restrictions first, so the pages do not open up to everyone.`,
      { name: group.name, pages: Number(sole.n) },
    );
  }
  await announceAccessChange(db, principal, id);
  await db.delete(spaceGrant).where(and(eq(spaceGrant.subjectType, "group"), eq(spaceGrant.subjectId, id)));
  await db
    .delete(pageRestriction)
    .where(and(eq(pageRestriction.subjectType, "group"), eq(pageRestriction.subjectId, id)));
  await db.delete(userGroup).where(eq(userGroup.id, id));
  await appendAudit(
    db,
    principal,
    { action: "group.delete", target: { type: "group", id, label: group.name } },
    meta,
  );
}

export async function listGroupMembers(db: Database, principal: Principal, id: string) {
  assertSession(principal);
  await loadGroup(db, principal, id);
  return db
    .select({ userId: user.id, name: user.name, email: user.email, image: user.image })
    .from(userGroupMember)
    .innerJoin(user, eq(user.id, userGroupMember.userId))
    .where(eq(userGroupMember.groupId, id))
    .orderBy(asc(user.name));
}

async function addMembers(db: Database, principal: Principal, groupId: string, userIds: string[]) {
  const ids = [...new Set(userIds)];
  const members = await db
    .select({ userId: member.userId })
    .from(member)
    .where(and(eq(member.organizationId, principal.organizationId), inArray(member.userId, ids)));
  if (members.length !== ids.length)
    throw invalid("group.members_outside", "Only members of this workspace can join a group.");
  await db
    .insert(userGroupMember)
    .values(ids.map((userId) => ({ groupId, userId })))
    .onConflictDoNothing();
}

export async function setGroupMember(
  db: Database,
  principal: Principal,
  groupId: string,
  input: { userId: string; member: boolean },
  meta?: RequestMeta,
) {
  assertAdmin(principal);
  const group = await loadGroup(db, principal, groupId);
  if (isSynced(group))
    throw invalid("group.synced", "This group comes from your directory; change its members there.");
  if (input.member) await addMembers(db, principal, groupId, [input.userId]);
  else {
    await db
      .delete(userGroupMember)
      .where(and(eq(userGroupMember.groupId, groupId), eq(userGroupMember.userId, input.userId)));
  }
  await announceAccessChange(db, principal, groupId);
  await appendAudit(
    db,
    principal,
    {
      action: input.member ? "group.member_add" : "group.member_remove",
      target: { type: "group", id: groupId, label: group.name },
      metadata: { userId: input.userId },
    },
    meta,
  );
  return loadGroup(db, principal, groupId);
}

// ---------------------------------------------------------------------------
// Subjects of grants and restrictions
// ---------------------------------------------------------------------------

/** Checks that every subject is a member or a group of this workspace. */
export async function assertSubjects(db: Database, organizationId: string, subjects: Subject[]) {
  const users = [...new Set(subjects.filter((s) => s.type === "user").map((s) => s.id))];
  const groups = [...new Set(subjects.filter((s) => s.type === "group").map((s) => s.id))];
  if (users.length) {
    const found = await db
      .select({ id: member.userId })
      .from(member)
      .where(and(eq(member.organizationId, organizationId), inArray(member.userId, users)));
    if (found.length !== users.length)
      throw invalid("subject.person_unknown", "That person is not a member of this workspace.");
  }
  if (groups.length) {
    const found = await db
      .select({ id: userGroup.id })
      .from(userGroup)
      .where(and(eq(userGroup.organizationId, organizationId), inArray(userGroup.id, groups)));
    if (found.length !== groups.length)
      throw invalid("subject.group_unknown", "That group does not exist in this workspace.");
  }
}

/** Names, emails and member counts for subjects; people who left and deleted groups are left out. */
export async function describeSubjects<T extends Subject>(
  db: Database,
  organizationId: string,
  subjects: T[],
): Promise<Array<T & SubjectView>> {
  const users = [...new Set(subjects.filter((s) => s.type === "user").map((s) => s.id))];
  const groups = [...new Set(subjects.filter((s) => s.type === "group").map((s) => s.id))];
  const [people, teams] = await Promise.all([
    users.length
      ? db
          .select({ id: user.id, name: user.name, email: user.email, image: user.image })
          .from(user)
          .innerJoin(member, and(eq(member.userId, user.id), eq(member.organizationId, organizationId)))
          .where(inArray(user.id, users))
      : [],
    groups.length
      ? db
          .select({ id: userGroup.id, name: userGroup.name, memberCount })
          .from(userGroup)
          .where(and(eq(userGroup.organizationId, organizationId), inArray(userGroup.id, groups)))
      : [],
  ]);
  const byUser = new Map(people.map((p) => [p.id, p]));
  const byGroup = new Map(teams.map((g) => [g.id, g]));
  return subjects.flatMap((s): Array<T & SubjectView> => {
    if (s.type === "user") {
      const p = byUser.get(s.id);
      return p ? [{ ...s, name: p.name, email: p.email, image: p.image, memberCount: null }] : [];
    }
    const g = byGroup.get(s.id);
    return g ? [{ ...s, name: g.name, email: null, image: null, memberCount: g.memberCount }] : [];
  });
}

/** Group ids the person belongs to. */
export async function groupIdsOf(db: Database, userId: string): Promise<Set<string>> {
  const rows = await db
    .select({ id: userGroupMember.groupId })
    .from(userGroupMember)
    .where(eq(userGroupMember.userId, userId));
  return new Set(rows.map((r) => r.id));
}
