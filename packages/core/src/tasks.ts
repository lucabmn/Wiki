import type { Database } from "@octavo/db";
import { page, pageReview, pageTask, type SpaceColor, space, user } from "@octavo/db/schema";
import { and, asc, desc, eq, isNull, or, type SQL, sql } from "drizzle-orm";
import {
  assert,
  canEditPages,
  canEditPage,
  effectiveSpaceAccess,
  grantLevelSql,
  pageEditBlockedSql,
  readablePageCondition,
} from "./access.ts";
import type { RequestMeta } from "./audit.ts";
import { tasksOf, withNewTask, withTaskDone } from "./chips.ts";
import { conflict, DomainError, notFound } from "./errors.ts";
import { assertCanEdit, auditPage, createPage, loadPage, writeUpdate } from "./pages.ts";
import { type Principal, workspacePolicy } from "./principal.ts";
import { ensurePersonalSpace } from "./spaces.ts";

/*
 * Tasks are the checklist items of pages that name a person or a date. The page stays the source of truth:
 * lists read the index (`page_task`), ticking writes the page.
 */

export type TaskItem = {
  pageId: string;
  /** Position among all checklist items of the page; ticking needs it together with `text`. */
  index: number;
  text: string;
  done: boolean;
  /** Calendar day, `2027-01-15`. */
  dueOn: string | null;
  assignee: { id: string; name: string; image: string | null } | null;
  pageTitle: string;
  pageIcon: string | null;
  space: { id: string; name: string; slug: string; icon: string; color: SpaceColor };
  /** In the caller's own private space. */
  isPrivate: boolean;
  /** Whether the caller may tick it. */
  canTick: boolean;
};

export type TaskFilter = {
  /** `mine`: given to the caller, and dated items of their private notes nobody is named in. */
  scope?: "mine" | "all";
  /** Tasks of one person; `all` only. */
  assigneeId?: string;
  done?: boolean;
  limit?: number;
};

const visible = (principal: Principal) =>
  and(
    readablePageCondition(principal),
    eq(pageTask.organizationId, principal.organizationId),
    isNull(page.deletedAt),
    eq(page.isMemory, false),
  );

const mine = (principal: Principal) =>
  or(
    eq(pageTask.assigneeId, principal.userId),
    and(eq(space.kind, "personal"), isNull(pageTask.assigneeId)),
  ) as SQL;

/** Tasks on pages the caller can read: open ones by due day (no day last), done ones by latest change. */
export async function listTasks(
  db: Database,
  principal: Principal,
  filter: TaskFilter = {},
): Promise<TaskItem[]> {
  const done = filter.done ?? false;
  const rows = await db
    .select({
      task: pageTask,
      pageTitle: page.title,
      pageIcon: page.icon,
      space,
      grant: grantLevelSql(principal),
      editBlocked: pageEditBlockedSql(principal),
      assigneeName: user.name,
      assigneeImage: user.image,
    })
    .from(pageTask)
    .innerJoin(page, eq(page.id, pageTask.pageId))
    .innerJoin(space, eq(space.id, page.spaceId))
    .leftJoin(user, eq(user.id, pageTask.assigneeId))
    .where(
      and(
        visible(principal),
        eq(pageTask.done, done),
        filter.scope === "all" ? undefined : mine(principal),
        filter.assigneeId ? eq(pageTask.assigneeId, filter.assigneeId) : undefined,
      ),
    )
    .orderBy(
      ...(done ? [desc(page.updatedAt)] : [sql`${pageTask.dueOn} asc nulls last`, desc(page.updatedAt)]),
      asc(pageTask.pageId),
      asc(pageTask.index),
    )
    .limit(Math.min(Math.max(filter.limit ?? 100, 1), 200));
  return rows.map(({ task, space: s, ...row }) => {
    const level = effectiveSpaceAccess(principal, s, row.grant ?? null);
    return {
      pageId: task.pageId,
      index: task.index,
      text: task.text,
      done: task.done,
      dueOn: task.dueOn,
      assignee:
        task.assigneeId && row.assigneeName
          ? { id: task.assigneeId, name: row.assigneeName, image: row.assigneeImage }
          : null,
      pageTitle: row.pageTitle,
      pageIcon: row.pageIcon,
      space: { id: s.id, name: s.name, slug: s.slug, icon: s.icon, color: s.color },
      isPrivate: s.kind === "personal",
      canTick:
        (canEditPages(level, principal, s.kind) && !row.editBlocked) || ownTask(principal, task.assigneeId),
    };
  });
}

/** How many open tasks the caller has. */
export async function countOpenTasks(db: Database, principal: Principal): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(pageTask)
    .innerJoin(page, eq(page.id, pageTask.pageId))
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(and(visible(principal), eq(pageTask.done, false), mine(principal)));
  return row?.n ?? 0;
}

/** People may tick what was given to them on pages they can only read; their AI clients may not. */
const ownTask = (principal: Principal, assigneeId: string | null) =>
  principal.via === "session" && assigneeId === principal.userId;

export type SetTaskInput = {
  pageId: string;
  index: number;
  /** The item's text as the caller saw it: a page that moved on is a conflict, never the wrong tick. */
  text: string;
  done: boolean;
};

const taskChanged = () =>
  conflict("task.changed", "The checklist changed in the meantime. Load it again and pick the task there.");

/** Ticks one checklist item, or opens it again, by writing the page like any other edit. */
export async function setTaskDone(
  db: Database,
  principal: Principal,
  input: SetTaskInput,
  meta?: RequestMeta,
): Promise<{ pageId: string; index: number; done: boolean; version: number }> {
  for (let attempt = 1; ; attempt++) {
    const access = await loadPage(db, principal, input.pageId);
    const { page: current, space: where } = access;
    // AI memory entries are no task lists for AI clients.
    if (current.isMemory && principal.via !== "session") throw notFound("page");
    const task = tasksOf(current.content)[input.index];
    if (principal.via !== "session")
      await assertCanEdit(db, principal, access, "page.edit_not_allowed", "You cannot edit this page.");
    else
      assert(
        canEditPage(access, principal) || (task !== undefined && ownTask(principal, task.assigneeId)),
        "task.not_allowed",
        "You can only tick your own tasks on this page.",
      );
    if (!task || task.text !== input.text.replace(/\s+/g, " ").trim()) throw taskChanged();
    const result = { pageId: current.id, index: input.index, done: input.done };
    if (task.done === input.done) return { ...result, version: current.version };
    try {
      const updated = await writeUpdate(db, principal, current, {
        version: current.version,
        content: withTaskDone(current.content, input.index, input.done),
        tick: true,
      });
      // A tick does not put a checked page in doubt.
      await db
        .update(pageReview)
        .set({ verifiedVersion: updated.version })
        .where(and(eq(pageReview.pageId, current.id), eq(pageReview.verifiedVersion, current.version)));
      await auditPage(
        db,
        principal,
        where,
        {
          action: input.done ? "task.complete" : "task.reopen",
          target: { type: "page", id: current.id, label: current.title },
          metadata: { index: input.index },
        },
        meta,
      );
      return { ...result, version: updated.version };
    } catch (error) {
      // Someone saved in the same moment: look at the page again, their change may not touch this item.
      if (attempt >= 3 || !(error instanceof DomainError) || error.reason !== "page.changed_elsewhere")
        throw error;
    }
  }
}

export type AddOwnTaskInput = {
  text: string;
  /** The day and how the person writes it, "15 Jan 2027". */
  due?: { day: string; label: string } | null;
  /** Title of the private note that collects them, in the person's language. */
  noteTitle: string;
};

/** Writes a task for the caller into their private note `noteTitle`, which is created the first time. */
export async function addOwnTask(
  db: Database,
  principal: Principal,
  input: AddOwnTaskInput,
): Promise<{ pageId: string }> {
  assert(principal.via === "session", "api.browser_only", "Add your own tasks in Octavo in your browser.");
  const own = await ensurePersonalSpace(db, principal);
  const task = {
    text: input.text.replace(/\s+/g, " ").trim(),
    due: input.due ?? null,
    assignee: { id: principal.userId, name: (await workspacePolicy(db, principal)).personName },
  };
  for (let attempt = 1; ; attempt++) {
    const [note] = await db
      .select()
      .from(page)
      .where(
        and(
          eq(page.spaceId, own.id),
          eq(page.title, input.noteTitle),
          eq(page.isMemory, false),
          isNull(page.deletedAt),
        ),
      )
      .orderBy(asc(page.createdAt))
      .limit(1);
    if (!note) {
      const created = await createPage(db, principal, {
        spaceId: own.id,
        title: input.noteTitle,
        content: withNewTask({ type: "doc", content: [] }, task),
      });
      return { pageId: created.id };
    }
    try {
      await writeUpdate(db, principal, note, {
        version: note.version,
        content: withNewTask(note.content, task),
      });
      return { pageId: note.id };
    } catch (error) {
      if (attempt >= 3 || !(error instanceof DomainError) || error.reason !== "page.changed_elsewhere")
        throw error;
    }
  }
}
