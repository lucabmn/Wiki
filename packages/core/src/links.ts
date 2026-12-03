import type { Database } from "@octavo/db";
import { page, pageLink, type SpaceColor, space, type TiptapNode } from "@octavo/db/schema";
import { env } from "@octavo/env";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { readableSpaceCondition } from "./access.ts";
import type { Principal } from "./principal.ts";

const PAGE_PATH = /^\/pages\/([A-Za-z0-9_-]{1,64})(?:[/?#]|$)/;

/** The page id an internal link points to: `/pages/<id>` or the same path on this app's own origin. */
export function linkedPageId(href: unknown, origin = env.APP_URL): string | null {
  if (typeof href !== "string") return null;
  let path = href.trim();
  const base = origin.replace(/\/+$/, "");
  if (path.startsWith(`${base}/`)) path = path.slice(base.length);
  return PAGE_PATH.exec(path)?.[1] ?? null;
}

/** Distinct ids of the pages a document links to, in order of first appearance. */
export function linkedPageIds(doc: TiptapNode, origin = env.APP_URL): string[] {
  const ids = new Set<string>();
  const visit = (node: TiptapNode) => {
    for (const mark of node.marks ?? []) {
      if (mark.type !== "link") continue;
      const id = linkedPageId(mark.attrs?.href, origin);
      if (id) ids.add(id);
    }
    for (const child of node.content ?? []) visit(child);
  };
  visit(doc);
  return [...ids];
}

/**
 * Makes `page_link` match the page's current content in one statement: drops links that are gone and adds
 * new ones to pages of the same workspace. Links to trashed pages are kept, so a restore brings them back.
 */
export async function syncPageLinks(
  db: Database,
  source: { id: string; organizationId: string },
  content: TiptapNode,
): Promise<void> {
  const targets = linkedPageIds(content).filter((id) => id !== source.id);
  const list = sql`array[${sql.join(
    targets.map((t) => sql`${t}`),
    sql`, `,
  )}]::text[]`;
  if (!targets.length) {
    await db.delete(pageLink).where(eq(pageLink.sourcePageId, source.id));
    return;
  }
  await db.execute(sql`
    with gone as (
      delete from ${pageLink}
      where ${pageLink.sourcePageId} = ${source.id} and not (${pageLink.targetPageId} = any(${list}))
    )
    insert into ${pageLink} (source_page_id, target_page_id, organization_id)
    select ${source.id}, ${page.id}, ${page.organizationId}
    from ${page}
    where ${page.id} = any(${list}) and ${page.organizationId} = ${source.organizationId}
    on conflict do nothing`);
}

export type LinkedPage = {
  id: string;
  title: string;
  icon: string | null;
  spaceId: string;
  spaceName: string;
  spaceSlug: string;
  spaceColor: SpaceColor;
  spaceIcon: string;
  isPrivate: boolean;
  isMemory: boolean;
  updatedAt: Date;
};

export type PageLinks = { outgoing: LinkedPage[]; backlinks: LinkedPage[] };

const MAX_LINKS = 200;

/**
 * Outgoing links and backlinks of one page, each side filtered to pages the caller can read and that are
 * not in the trash. Does not check access to the page itself: callers do (see `pageLinks` in pages.ts).
 */
export async function linksOf(db: Database, principal: Principal, pageId: string): Promise<PageLinks> {
  const outgoing = eq(pageLink.sourcePageId, pageId);
  const rows = await db
    .select({
      direction: sql<"out" | "in">`case when ${outgoing} then 'out' else 'in' end`,
      id: page.id,
      title: page.title,
      icon: page.icon,
      spaceId: space.id,
      spaceName: space.name,
      spaceSlug: space.slug,
      spaceColor: space.color,
      spaceIcon: space.icon,
      isPrivate: sql<boolean>`${space.kind} = 'personal'`,
      isMemory: page.isMemory,
      updatedAt: page.updatedAt,
    })
    .from(pageLink)
    .innerJoin(
      page,
      sql`${page.id} = case when ${outgoing} then ${pageLink.targetPageId} else ${pageLink.sourcePageId} end`,
    )
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(
      and(
        or(outgoing, eq(pageLink.targetPageId, pageId)),
        eq(pageLink.organizationId, principal.organizationId),
        isNull(page.deletedAt),
        readableSpaceCondition(principal),
      ),
    )
    .orderBy(asc(page.title))
    .limit(MAX_LINKS * 2);
  const links: PageLinks = { outgoing: [], backlinks: [] };
  for (const { direction, ...linked } of rows) {
    (direction === "out" ? links.outgoing : links.backlinks).push(linked);
  }
  return links;
}
