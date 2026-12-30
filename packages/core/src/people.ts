import type { Database } from "@octavo/db";
import { member, page, pageRestriction, space, spaceGrant, user, userGroupMember } from "@octavo/db/schema";
import { and, asc, eq, inArray, type SQL, sql } from "drizzle-orm";
import { pageAccessFor } from "./access.ts";
import { forbidden, notFound } from "./errors.ts";
import { hasScope, type Principal, WORKSPACE_ROLES } from "./principal.ts";

/*
 * People as others may pick them: name and picture, never an e-mail address. `pageReaders` answers "who can
 * read this page" for everyone at once and implements the same rules as access.ts, which answers it for one
 * caller: the space default or a grant (owners: always), narrowed by every view restriction on the path.
 */

export type Person = { id: string; name: string; image: string | null };

type PeopleFilter = { ids?: string[]; q?: string; limit?: number };

const MAX_PEOPLE = 200;
const limitOf = (limit = MAX_PEOPLE) => Math.min(Math.max(limit, 1), MAX_PEOPLE);

/** Every word of the search has to start a word of the name. */
function nameMatches(name: unknown, q: string | undefined): SQL | undefined {
  const words = (q ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 5);
  if (!words.length) return undefined;
  const like = (word: string) => word.replace(/[\\%_]/g, "\\$&");
  return sql.join(
    words.map((word) => sql`(${name} ilike ${`${like(word)}%`} or ${name} ilike ${`% ${like(word)}%`})`),
    sql` and `,
  );
}

/** The subject columns of a grant or restriction name the member `m` or one of their groups. */
const namesMember = (type: SQL, id: SQL) =>
  sql`((${type} = 'user' and ${id} = m.user_id) or (${type} = 'group' and ${id} in (select gm.group_id from ${userGroupMember} gm where gm.user_id = m.user_id)))`;

/** Members who can read a page that is not in the trash, by name; all of them without a `limit`. Does not check the caller. */
export async function pageReaders(
  db: Database,
  organizationId: string,
  pageId: string,
  filter: PeopleFilter = {},
): Promise<Person[]> {
  if (filter.ids && !filter.ids.length) return [];
  const text = (values: readonly string[]) =>
    sql.join(
      values.map((v) => sql`${v}`),
      sql`, `,
    );
  const matches = nameMatches(sql`u.name`, filter.q);
  const result = await db.execute<Person>(sql`
    with recursive chain(id, parent_id, depth) as (
      select p.id, p.parent_id, 0 from ${page} p where p.id = ${pageId}
      union all
      select p.id, p.parent_id, c.depth + 1 from ${page} p join chain c on p.id = c.parent_id where c.depth < 64
    )
    select u.id, u.name, u.image
    from ${member} m
    join ${user} u on u.id = m.user_id
    join ${page} p on p.id = ${pageId} and p.organization_id = m.organization_id and p.deleted_at is null
    join ${space} s on s.id = p.space_id and s.archived_at is null
    where m.organization_id = ${organizationId} and m.role in (${text(WORKSPACE_ROLES)})
      and (
        (s.kind = 'personal' and s.owner_id = m.user_id)
        or (s.kind = 'standard' and (
          m.role = 'owner'
          or (
            (s.default_access <> 'none' or exists (
              select 1 from ${spaceGrant} g where g.space_id = s.id and ${namesMember(sql`g.subject_type`, sql`g.subject_id`)}
            ))
            and not exists (
              select 1 from chain c join ${pageRestriction} r on r.page_id = c.id and r.kind = 'view'
              where not exists (
                select 1 from ${pageRestriction} r2
                where r2.page_id = r.page_id and r2.kind = 'view' and ${namesMember(sql`r2.subject_type`, sql`r2.subject_id`)}
              )
            )
          )
        ))
      )
      ${filter.ids ? sql`and u.id in (${text(filter.ids)})` : sql``}
      ${matches ? sql`and ${matches}` : sql``}
    order by u.name, u.id
    ${filter.limit === undefined ? sql`` : sql`limit ${limitOf(filter.limit)}`}`);
  return (result as unknown as { rows: Person[] }).rows.map(({ id, name, image }) => ({ id, name, image }));
}

/** Who a caller can mention on a page: the people who can read it. */
export async function listPageReaders(
  db: Database,
  principal: Principal,
  input: { pageId: string; q?: string; limit?: number },
): Promise<Person[]> {
  if (!(await pageAccessFor(db, principal, input.pageId))) throw notFound("page");
  return pageReaders(db, principal.organizationId, input.pageId, { ...input, limit: limitOf(input.limit) });
}

/** Members of the workspace by name. */
export async function listPeople(
  db: Database,
  principal: Principal,
  input: { q?: string; limit?: number } = {},
): Promise<Person[]> {
  if (!hasScope(principal, "wiki:read"))
    throw forbidden("api.scope_missing", "This credential cannot read the shared wiki.");
  return db
    .select({ id: user.id, name: user.name, image: user.image })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(
      and(
        eq(member.organizationId, principal.organizationId),
        inArray(member.role, [...WORKSPACE_ROLES]),
        nameMatches(user.name, input.q),
      ),
    )
    .orderBy(asc(user.name), asc(user.id))
    .limit(limitOf(input.limit));
}
