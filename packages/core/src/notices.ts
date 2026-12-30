import type { Database } from "@octavo/db";
import { inboxNotice } from "@octavo/db/schema";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { assert } from "./access.ts";
import { notFound } from "./errors.ts";
import { type Principal, workspacePolicy } from "./principal.ts";

/*
 * Inbox notices: short, content-free messages next to proposals. Memory activity of AI clients is one notice
 * per client and day, updated in place: "Claude remembered 3 things".
 */

export const MEMORY_ACTIVITY_NOTICE = "memory.activity";
/** A lower workspace retention cap makes some of the person's memory entries due. */
export const MEMORY_RETENTION_NOTICE = "memory.retention_cap";
/** The check of pages the person looks after ran out. */
export const REVIEW_DUE_NOTICE = "review.due";
export const NOTICE_KINDS = [MEMORY_ACTIVITY_NOTICE, MEMORY_RETENTION_NOTICE, REVIEW_DUE_NOTICE] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

export type MemoryActivity = "created" | "updated" | "forgotten";

export type MemoryActivityData = {
  /** Absent for a client without a name: the app words that in the language of the reader. */
  client?: string;
  /** UTC day, `2026-12-07`. */
  day: string;
  created?: number;
  updated?: number;
  forgotten?: number;
};

export type MemoryRetentionData = {
  /** Entries the new cap makes due. */
  entries: number;
  months: number;
  /** The earliest day they are deleted for good (`YYYY-MM-DD`); until then they can be restored. */
  deleteOn: string;
};

/** A client without a name in the English title, and in the key and `data.client` of rows stored earlier. */
export const UNNAMED_CLIENT = "An AI client";

const notice = (name: string) => sql`${inboxNotice}.${sql.identifier(name)}`;

/**
 * Counts one memory write of an AI client into the person's notice for this client and day (creating it,
 * or making it unread again). Nothing for the person's own writes in the app, imports included, or when the
 * person turned these notices off. Never throws: a notice must not fail the write it reports.
 */
export async function noteMemoryActivity(
  db: Database,
  principal: Principal,
  activity: MemoryActivity,
  now: Date = new Date(),
): Promise<void> {
  if (principal.via === "session") return;
  try {
    const policy = await workspacePolicy(db, principal);
    if (!policy.memoryNotices) return;
    const client = (principal.client ?? "").trim().slice(0, 100) || undefined;
    const day = now.toISOString().slice(0, 10);
    const data: MemoryActivityData = { ...(client ? { client } : {}), day, [activity]: 1 };
    await db
      .insert(inboxNotice)
      .values({
        organizationId: principal.organizationId,
        userId: principal.userId,
        kind: MEMORY_ACTIVITY_NOTICE,
        key: `${MEMORY_ACTIVITY_NOTICE}:${day}:${(client ?? UNNAMED_CLIENT).toLowerCase()}`,
        count: 1,
        data,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [inboxNotice.organizationId, inboxNotice.userId, inboxNotice.key],
        set: {
          count: sql`${notice("count")} + 1`,
          data: sql`${notice("data")} || jsonb_build_object(${activity}::text, coalesce((${notice("data")} ->> ${activity}::text)::int, 0) + 1)`,
          readAt: null,
          updatedAt: now,
        },
      });
  } catch (error) {
    console.warn("[octavo] notice skipped", error);
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Claude remembered 3 things", "Claude remembered 2 things and updated 1", "Claude forgot 1 thing". */
export function memoryNoticeTitle(data: MemoryActivityData): string {
  const parts: string[] = [];
  if (data.created) parts.push(`remembered ${plural(data.created, "thing", "things")}`);
  if (data.updated)
    parts.push(
      parts.length ? `updated ${data.updated}` : `updated ${plural(data.updated, "memory", "memories")}`,
    );
  if (data.forgotten)
    parts.push(
      parts.length ? `forgot ${data.forgotten}` : `forgot ${plural(data.forgotten, "thing", "things")}`,
    );
  const what =
    parts.length > 1
      ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
      : (parts[0] ?? "changed your memory");
  return `${data.client ?? UNNAMED_CLIENT} ${what}`;
}

/** The memory screen narrowed to what the notice is about: this client (if it has a name), from that day on. */
export const memoryNoticeLink = ({ client, day }: MemoryActivityData) =>
  `/memory?${new URLSearchParams({ ...(client && client !== UNNAMED_CLIENT ? { via: client } : {}), since: day }).toString()}`;

export type InboxNoticeView = {
  id: string;
  kind: NoticeKind;
  title: string;
  /** Changes counted in this notice. */
  count: number;
  /** Kind-specific counts, e.g. `{ client, day, created, updated, forgotten }`. */
  data: Record<string, unknown>;
  /** App path to open, e.g. `/memory?via=Claude&since=2026-12-07`. */
  link: string;
  readAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

/** "3 memory entries will be deleted on 2027-01-06 under the workspace limit. …" */
export const retentionNoticeTitle = (data: MemoryRetentionData) =>
  `${plural(data.entries, "memory entry", "memory entries")} will be deleted on ${data.deleteOn} under the workspace limit. Until then you can restore ${data.entries === 1 ? "it" : "them"} from the trash.`;

/** Title and app path per kind. */
const wordingOf = (row: typeof inboxNotice.$inferSelect): { title: string; link: string } => {
  if (row.kind === REVIEW_DUE_NOTICE)
    return { title: `${plural(row.count, "page needs", "pages need")} another check`, link: "/ai/knowledge" };
  if (row.kind === MEMORY_RETENTION_NOTICE)
    return { title: retentionNoticeTitle(row.data as MemoryRetentionData), link: "/memory" };
  const data = row.data as MemoryActivityData;
  return { title: memoryNoticeTitle(data), link: memoryNoticeLink(data) };
};

const viewOf = (row: typeof inboxNotice.$inferSelect): InboxNoticeView => {
  return {
    id: row.id,
    kind: row.kind as NoticeKind,
    ...wordingOf(row),
    count: row.count,
    data: row.data,
    readAt: row.readAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
};

const own = (principal: Principal) =>
  and(eq(inboxNotice.organizationId, principal.organizationId), eq(inboxNotice.userId, principal.userId));

const sessionOnly = (principal: Principal) =>
  assert(principal.via === "session", "api.browser_only", "Open your Inbox in Octavo in your browser.");

/** The caller's notices, most recently updated first. Keyset paging by `before` (an `updatedAt`). */
export async function listNotices(
  db: Database,
  principal: Principal,
  input: { limit?: number; before?: Date; unread?: boolean } = {},
): Promise<{ items: InboxNoticeView[]; nextBefore: Date | null }> {
  sessionOnly(principal);
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const rows = await db
    .select()
    .from(inboxNotice)
    .where(
      and(
        own(principal),
        input.unread ? isNull(inboxNotice.readAt) : undefined,
        input.before ? sql`${inboxNotice.updatedAt} < ${input.before.toISOString()}::timestamptz` : undefined,
      ),
    )
    .orderBy(desc(inboxNotice.updatedAt), desc(inboxNotice.id))
    .limit(limit + 1);
  const items = rows.slice(0, limit).map(viewOf);
  return { items, nextBefore: rows.length > limit ? (items.at(-1)?.updatedAt ?? null) : null };
}

export async function countUnreadNotices(db: Database, principal: Principal): Promise<number> {
  sessionOnly(principal);
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(inboxNotice)
    .where(and(own(principal), isNull(inboxNotice.readAt)));
  return row?.n ?? 0;
}

/** Marks one notice read (`id`) or all of them. */
export async function markNoticesRead(
  db: Database,
  principal: Principal,
  id?: string,
): Promise<{ updated: number }> {
  sessionOnly(principal);
  const rows = await db
    .update(inboxNotice)
    .set({ readAt: new Date(), updatedAt: sql`${notice("updated_at")}` })
    .where(and(own(principal), id ? eq(inboxNotice.id, id) : isNull(inboxNotice.readAt)))
    .returning({ id: inboxNotice.id });
  if (id && !rows.length) throw notFound("notice");
  return { updated: rows.length };
}

/** Deletes one notice of the caller. */
export async function dismissNotice(db: Database, principal: Principal, id: string): Promise<void> {
  sessionOnly(principal);
  const rows = await db
    .delete(inboxNotice)
    .where(and(own(principal), eq(inboxNotice.id, id)))
    .returning({ id: inboxNotice.id });
  if (!rows.length) throw notFound("notice");
}
