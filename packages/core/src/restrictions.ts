import type { Database } from "@octavo/db";
import { page, pageRestriction, type PageRestrictionKind } from "@octavo/db/schema";
import { eq, inArray, sql } from "drizzle-orm";
import { assert, mayChangeRestrictions } from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { recordChange } from "./changes.ts";
import { invalid } from "./errors.ts";
import { assertSubjects, describeSubjects, groupIdsOf, type Subject, type SubjectView } from "./groups.ts";
import { loadPage } from "./pages.ts";
import type { Principal } from "./principal.ts";

/*
 * Page restrictions: who may view and who may edit a page and its subpages. They only narrow what the space
 * allows, apply along the whole path (a subpage is visible only to those every restricted ancestor names)
 * and stay with the page when it moves. Workspace owners pass all of them. The checks themselves live in
 * access.ts (`readablePageCondition`, `pageEditBlockedSql`); this module reads and changes them.
 */

export const MAX_RESTRICTION_SUBJECTS = 200;

export type RestrictionLists = { view: SubjectView[]; edit: SubjectView[] };

export type PageRestrictions = RestrictionLists & {
  pageId: string;
  /** Restrictions of pages above, root first; they apply here too. */
  inherited: Array<RestrictionLists & { pageId: string; title: string }>;
  /** Whether the caller may change this page's restrictions. */
  canChange: boolean;
};

type Row = { pageId: string; kind: PageRestrictionKind; type: Subject["type"]; id: string };

/** The page and its ancestors, root first, with their restriction rows. */
async function chainOf(db: Database, pageId: string) {
  const result = await db.execute<{ id: string; title: string; depth: number }>(sql`
    with recursive chain(id, title, parent_id, depth) as (
      select id, title, parent_id, 0 from ${page} where id = ${pageId}
      union all
      select p.id, p.title, p.parent_id, c.depth + 1 from ${page} p join chain c on p.id = c.parent_id where c.depth < 64
    )
    select id, title, depth from chain order by depth desc`);
  const chain = (result as unknown as { rows: { id: string; title: string; depth: number }[] }).rows;
  const rows: Row[] = chain.length
    ? await db
        .select({
          pageId: pageRestriction.pageId,
          kind: pageRestriction.kind,
          type: pageRestriction.subjectType,
          id: pageRestriction.subjectId,
        })
        .from(pageRestriction)
        .where(
          inArray(
            pageRestriction.pageId,
            chain.map((c) => c.id),
          ),
        )
    : [];
  return { chain, rows };
}

async function listsOf(db: Database, organizationId: string, rows: Row[]): Promise<RestrictionLists> {
  const described = await describeSubjects(
    db,
    organizationId,
    rows.map((r) => ({ type: r.type, id: r.id, kind: r.kind })),
  );
  const strip = (s: (typeof described)[number]): SubjectView => ({
    type: s.type,
    id: s.id,
    name: s.name,
    email: s.email,
    image: s.image,
    memberCount: s.memberCount,
  });
  return {
    view: described.filter((s) => s.kind === "view").map(strip),
    edit: described.filter((s) => s.kind === "edit").map(strip),
  };
}

/** The restrictions of a page the caller can read, its own and inherited ones. */
export async function getPageRestrictions(
  db: Database,
  principal: Principal,
  pageId: string,
): Promise<PageRestrictions> {
  const access = await loadPage(db, principal, pageId);
  const { chain, rows } = await chainOf(db, pageId);
  const hasEdit = rows.some((r) => r.kind === "edit");
  const inherited = [];
  for (const c of chain.slice(0, -1)) {
    const own = rows.filter((r) => r.pageId === c.id);
    if (own.length)
      inherited.push({ pageId: c.id, title: c.title, ...(await listsOf(db, principal.organizationId, own)) });
  }
  return {
    pageId,
    ...(await listsOf(
      db,
      principal.organizationId,
      rows.filter((r) => r.pageId === pageId),
    )),
    inherited,
    canChange: mayChangeRestrictions(access, principal, hasEdit),
  };
}

const keyOf = (s: Subject) => `${s.type}:${s.id}`;

function cleanList(list: Subject[]): Subject[] {
  const seen = new Map<string, Subject>();
  for (const s of list) seen.set(keyOf(s), { type: s.type, id: s.id });
  if (seen.size > MAX_RESTRICTION_SUBJECTS) {
    throw invalid(
      "restriction.too_many_subjects",
      `A restriction can name at most ${MAX_RESTRICTION_SUBJECTS} people and groups.`,
      { max: MAX_RESTRICTION_SUBJECTS },
    );
  }
  return [...seen.values()];
}

/**
 * Replaces a page's own view and edit lists (an empty list removes that restriction). Needs space manage, or
 * being allowed to edit the page under an existing edit restriction. Whoever sets a non-empty list is on it
 * (directly or through a group), so nobody locks themselves out.
 */
export async function setPageRestrictions(
  db: Database,
  principal: Principal,
  pageId: string,
  input: { view: Subject[]; edit: Subject[] },
  meta?: RequestMeta,
): Promise<PageRestrictions> {
  assert(
    principal.via === "session",
    "api.browser_only",
    "Change page restrictions in Octavo in your browser.",
  );
  const access = await loadPage(db, principal, pageId);
  if (access.space.kind !== "standard")
    throw invalid("restriction.private_note", "Private notes are only visible to you already.");
  const { rows } = await chainOf(db, pageId);
  assert(
    mayChangeRestrictions(
      access,
      principal,
      rows.some((r) => r.kind === "edit"),
    ),
    "restriction.not_allowed",
    "Only space managers, or people allowed to edit this restricted page, can change its restrictions.",
  );
  const view = cleanList(input.view);
  const edit = cleanList(input.edit);
  await assertSubjects(db, principal.organizationId, [...view, ...edit]);

  const mine = await groupIdsOf(db, principal.userId);
  const covers = (list: Subject[]) =>
    list.some((s) => (s.type === "user" ? s.id === principal.userId : mine.has(s.id)));
  const me: Subject = { type: "user", id: principal.userId };
  if (view.length && !covers(view)) view.push(me);
  if (edit.length && !covers(edit)) edit.push(me);

  const values = [
    ...view.map((s) => ({ kind: "view" as const, ...s })),
    ...edit.map((s) => ({ kind: "edit" as const, ...s })),
  ].map((r) => ({
    pageId,
    organizationId: principal.organizationId,
    kind: r.kind,
    subjectType: r.type,
    subjectId: r.id,
    createdBy: principal.userId,
  }));
  await db.transaction(async (tx) => {
    await tx.delete(pageRestriction).where(eq(pageRestriction.pageId, pageId));
    if (values.length) await tx.insert(pageRestriction).values(values);
  });

  // Readers of the subtree may have lost (or gained) access: the change feed says so for every page.
  const subtree = await db.execute<{ id: string }>(sql`
    with recursive tree(id) as (
      select id from ${page} where id = ${pageId}
      union
      select p.id from ${page} p join tree t on p.parent_id = t.id
    ) select id from tree`);
  const ids = (subtree as unknown as { rows: { id: string }[] }).rows.map((r) => r.id);
  await appendAudit(
    db,
    principal,
    {
      action: "page.restrictions_set",
      target: { type: "page", id: pageId, label: access.page.title },
      metadata: { view: view.length, edit: edit.length, pages: ids.length },
    },
    meta,
  );
  await recordChange(db, principal, { type: "page.access_changed", space: access.space, pageIds: ids });
  return getPageRestrictions(db, principal, pageId);
}
