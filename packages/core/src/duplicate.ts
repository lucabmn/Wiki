import type { Database } from "@octavo/db";
import { page, pageRestriction, space, type TiptapNode } from "@octavo/db/schema";
import { createId } from "@paralleldrive/cuid2";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { assert, assertAiMayWrite, canEditPages, readablePageCondition } from "./access.ts";
import type { RequestMeta } from "./audit.ts";
import { invalid } from "./errors.ts";
import { copyFiles, type FileCopies } from "./files/copy.ts";
import type { StorageDriver } from "./files/storage.ts";
import { groupIdsOf } from "./groups.ts";
import { linkedPageId, syncPageLinks } from "./links.ts";
import { auditPage, createPage, loadPage, type Page, type WrittenPage } from "./pages.ts";
import type { Principal } from "./principal.ts";

/** Pages copied at once, the page itself included. */
export const MAX_DUPLICATE_PAGES = 100;
const TITLE_MAX = 200;

/** Subpages the caller can read, parents first and in order. What they cannot read is left out in silence. */
async function readableSubpages(db: Database, principal: Principal, rootId: string): Promise<Page[]> {
  const all: Page[] = [];
  let frontier = [rootId];
  while (frontier.length) {
    const rows = await db
      .select({ page })
      .from(page)
      .innerJoin(space, eq(space.id, page.spaceId))
      .where(
        and(
          inArray(page.parentId, frontier),
          isNull(page.deletedAt),
          eq(page.isMemory, false),
          readablePageCondition(principal),
        ),
      )
      .orderBy(asc(sql`${page.position} collate "C"`))
      .limit(MAX_DUPLICATE_PAGES + 1);
    all.push(...rows.map((r) => r.page));
    if (all.length >= MAX_DUPLICATE_PAGES) {
      throw invalid(
        "page.duplicate_too_many",
        `At most ${MAX_DUPLICATE_PAGES} pages can be duplicated at once.`,
        { max: MAX_DUPLICATE_PAGES },
      );
    }
    frontier = rows.map((r) => r.page.id);
  }
  return all;
}

/** Links between the copied pages lead to the copies; every other link stays. */
function relink(node: TiptapNode, copies: ReadonlyMap<string, string>): TiptapNode {
  return {
    ...node,
    ...(node.marks
      ? {
          marks: node.marks.map((mark) => {
            const target = mark.type === "link" ? linkedPageId(mark.attrs?.href) : null;
            const copy = target && copies.get(target);
            return copy
              ? { ...mark, attrs: { ...mark.attrs, href: String(mark.attrs?.href).replace(target, copy) } }
              : mark;
          }),
        }
      : {}),
    ...(node.content ? { content: node.content.map((child) => relink(child, copies)) } : {}),
  };
}

/** The restrictions a copy starts with: the same ones, and whoever copies a page may edit their copy. */
async function copiedRestrictions(db: Database, principal: Principal, pageIds: string[]) {
  const rows = await db.select().from(pageRestriction).where(inArray(pageRestriction.pageId, pageIds));
  const mine = rows.length ? await groupIdsOf(db, principal.userId) : new Set<string>();
  const byPage = new Map<string, Omit<typeof pageRestriction.$inferInsert, "pageId">[]>();
  for (const { pageId, kind, subjectType, subjectId } of rows) {
    const list = byPage.get(pageId) ?? [];
    byPage.set(pageId, list);
    list.push({
      organizationId: principal.organizationId,
      kind,
      subjectType,
      subjectId,
      createdBy: principal.userId,
    });
  }
  for (const list of byPage.values()) {
    const edit = list.filter((r) => r.kind === "edit");
    const covered = edit.some((r) =>
      r.subjectType === "user" ? r.subjectId === principal.userId : mine.has(r.subjectId),
    );
    if (edit.length && !covered) {
      list.push({
        organizationId: principal.organizationId,
        kind: "edit",
        subjectType: "user",
        subjectId: principal.userId,
        createdBy: principal.userId,
      });
    }
  }
  return byPage;
}

export type DuplicatePageInput = {
  /** Title of the copy; default "<title> (copy)". The app sends it in the person's language. */
  title?: string;
  withSubpages?: boolean;
};

/**
 * Copies a page right behind the original, as the caller's page: title, icon, content with files of its own,
 * and its restrictions. Nobody is notified, and comments, history, checks and read confirmations stay behind.
 */
export async function duplicatePage(
  db: Database,
  storage: StorageDriver,
  principal: Principal,
  id: string,
  input: DuplicatePageInput = {},
  meta?: RequestMeta,
): Promise<{ page: WrittenPage; count: number }> {
  const { page: source, space: where, level } = await loadPage(db, principal, id);
  await assertAiMayWrite(db, principal, where);
  assert(
    canEditPages(level, principal, where.kind),
    "page.create_not_allowed",
    "You cannot create pages in this space.",
  );
  if (source.isMemory)
    throw invalid("page.duplicate_memory", "Entries of the AI memory cannot be duplicated.");
  const pages = [source, ...(input.withSubpages ? await readableSubpages(db, principal, id) : [])];
  const ids = pages.map((p) => p.id);
  const copies = new Map(ids.map((pageId) => [pageId, createId()]));
  const restrictions = await copiedRestrictions(db, principal, ids);
  const title =
    input.title?.trim().slice(0, TITLE_MAX) ??
    (source.title ? `${source.title.slice(0, TITLE_MAX - 7)} (copy)` : "");

  const files = copyFiles(db, storage, principal);
  try {
    const prepared: (FileCopies & { source: Page })[] = [];
    for (const p of pages) {
      // Files of other pages keep following those pages, as they do in the original.
      const copied = await files.copy(relink(p.content, copies), { only: (f) => f.pageId === p.id });
      prepared.push({ source: p, ...copied });
    }
    const created = await db.transaction(async (txn) => {
      const tx = txn as unknown as Database;
      const written: WrittenPage[] = [];
      for (const { source: p, content, attach } of prepared) {
        const root = p.id === id;
        const copy = await createPage(
          tx,
          principal,
          {
            spaceId: p.spaceId,
            parentId: root ? p.parentId : (copies.get(p.parentId ?? "") ?? null),
            title: root ? title : p.title,
            icon: p.icon,
            content,
            status: p.status,
            ...(root ? { afterId: p.id } : {}),
          },
          meta,
          { id: copies.get(p.id), restrictions: restrictions.get(p.id), silent: true, audit: false },
        );
        await attach(tx, copy.id);
        written.push(copy);
      }
      // A copy may link to one that was created after it.
      if (prepared.length > 1) {
        for (const { source: p, content } of prepared) {
          const copyId = copies.get(p.id);
          if (copyId) await syncPageLinks(tx, { id: copyId, organizationId: p.organizationId }, content);
        }
      }
      const [first] = written;
      if (!first) throw new Error("Nothing was duplicated");
      await auditPage(
        tx,
        principal,
        where,
        {
          action: "page.duplicate",
          target: { type: "page", id: first.id, label: title },
          metadata: { from: id, count: written.length },
        },
        meta,
        written.map((w) => w.id),
      );
      return first;
    });
    return { page: created, count: prepared.length };
  } catch (error) {
    await files.discard();
    throw error;
  }
}
