import type { Database } from "@octavo/db";
import { member, page, pageTask, type TiptapNode } from "@octavo/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { mentionedPeople, tasksOf } from "./chips.ts";
import { notifyAboutPage } from "./notices.ts";
import { pageReaders } from "./people.ts";
import { type Principal, workspacePolicy } from "./principal.ts";

type Target = { id: string; organizationId: string; version: number };

/** Rows for the items that name a person or a date. People outside the workspace count as nobody. */
async function taskRows(db: Database, target: Target, content: TiptapNode) {
  const tasks = tasksOf(content).filter((task) => task.assigneeId || task.dueOn);
  const ids = [...new Set(tasks.flatMap((task) => task.assigneeId ?? []))];
  const members = new Set(
    ids.length
      ? (
          await db
            .select({ id: member.userId })
            .from(member)
            .where(and(eq(member.organizationId, target.organizationId), inArray(member.userId, ids)))
        ).map((row) => row.id)
      : [],
  );
  return tasks
    .map((task) => ({
      ...task,
      assigneeId: task.assigneeId && members.has(task.assigneeId) ? task.assigneeId : null,
      pageId: target.id,
      organizationId: target.organizationId,
    }))
    .filter((task) => task.assigneeId || task.dueOn);
}

/** Makes `page_task` match the page's current content. Belongs next to every `syncPageLinks`. */
export async function syncPageTasks(db: Database, target: Target, content: TiptapNode): Promise<void> {
  const rows = await taskRows(db, target, content);
  if (!rows.length) {
    // Nearly every write: one statement, and none of its business when a newer write already ran.
    await db
      .delete(pageTask)
      .where(
        and(
          eq(pageTask.pageId, target.id),
          sql`not exists (select 1 from ${page} p where p.id = ${target.id} and p.version > ${target.version})`,
        ),
      );
    return;
  }
  await db.transaction(async (txn) => {
    const tx = txn as unknown as Database;
    const [current] = await tx
      .select({ version: page.version, content: page.content })
      .from(page)
      .where(eq(page.id, target.id))
      .for("update");
    if (!current) return;
    // Two writes in a row may arrive here in either order: what the page says now wins.
    const latest = current.version > target.version ? await taskRows(tx, target, current.content) : rows;
    await tx.delete(pageTask).where(eq(pageTask.pageId, target.id));
    if (latest.length) await tx.insert(pageTask).values(latest);
  });
}

/**
 * Tells people that a page names them for the first time: with an open task of theirs as a task, otherwise as
 * a mention. Only people who can read the page. Never throws, a notice must not fail the write it reports.
 */
export async function notifyNamedPeople(
  db: Database,
  principal: Principal,
  target: { id: string; organizationId: string; isMemory: boolean },
  before: TiptapNode | null,
  after: TiptapNode,
): Promise<void> {
  try {
    const people = mentionedPeople(after).filter((id) => id !== principal.userId);
    if (!people.length || target.isMemory) return;
    const known = new Set(before ? mentionedPeople(before) : []);
    const [was, now] = [before ? tasksOf(before) : [], tasksOf(after)];
    const assigned = new Map<string, string | null>();
    for (const id of people) {
      const [old, tasks] = [was, now].map((list) => list.filter((task) => task.assigneeId === id));
      // Rewording, ticking or moving a task of theirs is no news; one more is.
      if (!old || !tasks || tasks.length <= old.length) continue;
      const texts = new Set(old.map((task) => task.text));
      const open = tasks.filter((task) => !task.done);
      const added = open.find((task) => !texts.has(task.text)) ?? open.at(-1);
      if (added) assigned.set(id, added.dueOn);
    }
    const mentioned = people.filter((id) => !known.has(id) && !assigned.has(id));
    const readers = await pageReaders(db, target.organizationId, target.id, {
      ids: [...assigned.keys(), ...mentioned],
    });
    if (!readers.length) return;
    const mayRead = new Set(readers.map((person) => person.id));
    const actor = { id: principal.userId, name: (await workspacePolicy(db, principal)).personName };
    const base = { organizationId: target.organizationId, pageId: target.id, actor };
    for (const [id, dueOn] of assigned) {
      if (mayRead.has(id))
        await notifyAboutPage(db, {
          ...base,
          kind: "task.assigned",
          userIds: [id],
          ...(dueOn ? { dueOn } : {}),
        });
    }
    await notifyAboutPage(db, {
      ...base,
      kind: "page.mention",
      userIds: mentioned.filter((id) => mayRead.has(id)),
    });
  } catch (error) {
    console.warn("[octavo] notice skipped", error);
  }
}
