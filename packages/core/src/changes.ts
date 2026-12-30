import type { Database } from "@octavo/db";
import { changeEvent, type SpaceKind, webhook } from "@octavo/db/schema";
import { env } from "@octavo/env";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { accessibleSpaceIds, restrictedPageIds } from "./access.ts";
import { enqueue, registerJobHandler } from "./jobs/queue.ts";
import { ALL_SCOPES, hasScope, type Principal, principalFromSession } from "./principal.ts";

/*
 * The change feed: what changed in the shared wiki, for AI platforms that keep their own index or react to
 * changes. Events carry ids and types only. Readers get every event of pages they can read. Of other
 * spaces they only learn that access changed (no actor), so an index can drop what it may no longer show;
 * the same for a page whose restrictions now keep them out. Private notes never appear.
 */

export const PAGE_CHANGES = [
  "page.created",
  "page.updated",
  "page.moved",
  "page.published",
  "page.trashed",
  "page.restored",
  "page.deleted",
  "page.access_changed",
] as const;
export const SPACE_CHANGES = [
  "space.created",
  "space.updated",
  "space.access_changed",
  "space.archived",
] as const;
export const CHANGE_TYPES = [...PAGE_CHANGES, ...SPACE_CHANGES] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];

/** Audit actions that are changes, and the event each becomes. */
const FROM_AUDIT: Record<string, ChangeType> = {
  "page.create": "page.created",
  "page.duplicate": "page.created",
  "page.publish_note": "page.created",
  "page.update": "page.updated",
  "task.complete": "page.updated",
  "task.reopen": "page.updated",
  "page.restore_version": "page.updated",
  "page.move": "page.moved",
  "page.publish": "page.published",
  "page.trash": "page.trashed",
  "page.restore": "page.restored",
  "page.delete": "page.deleted",
  "page.restrictions_set": "page.access_changed",
  "space.create": "space.created",
  "space.update": "space.updated",
  "space.access_update": "space.access_changed",
  "space.grant_set": "space.access_changed",
  "space.grant_remove": "space.access_changed",
  // Written by earlier versions.
  "space.visibility_change": "space.access_changed",
  "space.member_set": "space.access_changed",
  "space.member_remove": "space.access_changed",
  "space.archive": "space.archived",
};

export const changeTypeOf = (auditAction: string): ChangeType | undefined => FROM_AUDIT[auditAction];

const ACTOR_TYPE = { session: "user", api_key: "api_key", oauth: "oauth_client" } as const;

export type RecordChangeInput = {
  type: ChangeType;
  space: { id: string; kind: SpaceKind };
  /** Page events: every page affected (a moved or trashed page with its subpages). */
  pageIds?: string[];
};

/** Appends events (one per page, or one for a space event) and queues webhook deliveries. */
export async function recordChange(db: Database, principal: Principal, input: RecordChangeInput) {
  if (input.space.kind === "personal") return;
  const base = {
    organizationId: principal.organizationId,
    type: input.type,
    spaceId: input.space.id,
    actorType: ACTOR_TYPE[principal.via],
    actorLabel: principal.actorLabel,
  };
  const rows = input.pageIds?.length
    ? input.pageIds.map((pageId) => ({ ...base, pageId }))
    : [{ ...base, pageId: null }];
  const inserted = await db
    .insert(changeEvent)
    .values(rows)
    .returning({ seq: changeEvent.seq, pageId: changeEvent.pageId });
  await queueDeliveries(
    db,
    principal.organizationId,
    { type: input.type, spaceId: input.space.id },
    inserted,
  );
}

/** Events after which a reader without access gets a bare "re-check access" hint. */
const ACCESS_HINTS: ReadonlySet<string> = new Set<ChangeType>(["space.access_changed", "space.archived"]);

export type Visibility = "full" | "hint" | "hidden";

/** What a reader may see of the feed: readable spaces, and pages a view restriction hides from them. */
export type FeedReader = { readable: ReadonlySet<string>; hiddenPages?: ReadonlySet<string> };

/**
 * How much of an event a reader gets. A page they cannot see is hidden, except the event saying its access
 * changed, which comes as a hint (with the page id) when they can read its space.
 */
export function visibilityOf(
  event: { type: string; spaceId: string; pageId?: string | null },
  reader: FeedReader | ReadonlySet<string>,
): Visibility {
  const { readable, hiddenPages } =
    reader instanceof Set ? { readable: reader, hiddenPages: undefined } : (reader as FeedReader);
  if (!readable.has(event.spaceId)) return ACCESS_HINTS.has(event.type) ? "hint" : "hidden";
  if (event.pageId && hiddenPages?.has(event.pageId))
    return event.type === "page.access_changed" ? "hint" : "hidden";
  return "full";
}

/** A feed reader for `principal`, for the given events. */
async function readerFor(
  db: Database,
  principal: Principal,
  pageIds: Array<string | null>,
): Promise<FeedReader> {
  const readable = new Set(await accessibleSpaceIds(db, principal));
  const ids = pageIds.filter((id): id is string => Boolean(id));
  return { readable, hiddenPages: await restrictedPageIds(db, principal, ids) };
}

/**
 * A webhook sees what the admin who created it can read, as in the app (AI settings do not apply: a webhook
 * is the workspace's own infrastructure). Without that person (left the workspace), what every member can
 * read: spaces with default access and pages without view restrictions.
 */
async function webhookReader(
  db: Database,
  organizationId: string,
  createdBy: string | null,
  pageIds: Array<string | null>,
) {
  const creator = createdBy
    ? await principalFromSession(db, { userId: createdBy, activeOrganizationId: organizationId }).catch(
        () => null,
      )
    : null;
  const anyone: Principal = {
    userId: "",
    organizationId,
    role: "editor",
    via: "session",
    scopes: ALL_SCOPES,
    actorLabel: "",
  };
  return readerFor(db, creator ?? anyone, pageIds);
}

async function queueDeliveries(
  db: Database,
  organizationId: string,
  event: { type: ChangeType; spaceId: string },
  inserted: Array<{ seq: number; pageId: string | null }>,
) {
  const hooks = await db
    .select({ id: webhook.id, events: webhook.events, createdBy: webhook.createdBy })
    .from(webhook)
    .where(and(eq(webhook.organizationId, organizationId), eq(webhook.enabled, true)));
  for (const hook of hooks) {
    if (hook.events.length && !hook.events.includes(event.type)) continue;
    const reader = await webhookReader(
      db,
      organizationId,
      hook.createdBy,
      inserted.map((r) => r.pageId),
    );
    for (const { seq, pageId } of inserted) {
      const visibility = visibilityOf({ ...event, pageId }, reader);
      if (visibility === "hidden") continue;
      await enqueue(db, {
        kind: WEBHOOK_DELIVERY_JOB,
        organizationId,
        payload: { webhookId: hook.id, seq, ...(visibility === "hint" ? { hint: true } : {}) },
        dedupeKey: `webhook:${hook.id}:${seq}`,
        maxAttempts: 6,
      });
    }
  }
}

export const WEBHOOK_DELIVERY_JOB = "webhook.deliver";

/** The public shape of an event (feed and webhook body). */
export type ChangeEventView = {
  id: string;
  type: ChangeType;
  occurredAt: Date;
  spaceId: string;
  pageId: string | null;
  /** API URL of the page (`GET` it with your own credentials for title and content). */
  pageUrl: string | null;
  actor: { type: string; label: string };
};

/**
 * `hint`: the reader cannot read the space (or page); only the bare event remains. A page whose access
 * changed keeps its id, so an index can drop that page.
 */
export function viewOf(
  row: typeof changeEvent.$inferSelect,
  appUrl = env.APP_URL,
  hint = false,
): ChangeEventView {
  if (hint) {
    return {
      id: String(row.seq),
      type: row.type as ChangeType,
      occurredAt: row.createdAt,
      spaceId: row.spaceId,
      pageId: row.type === "page.access_changed" ? row.pageId : null,
      pageUrl: null,
      actor: { type: "hidden", label: "" },
    };
  }
  return {
    id: String(row.seq),
    type: row.type as ChangeType,
    occurredAt: row.createdAt,
    spaceId: row.spaceId,
    pageId: row.pageId,
    pageUrl: row.pageId ? `${appUrl}/api/v1/pages/${row.pageId}` : null,
    actor: { type: row.actorType, label: row.actorLabel },
  };
}

export type ListChangesInput = {
  /** Cursor from the previous call (`cursor`); omitted: from the oldest kept event. */
  after?: string;
  limit?: number;
  types?: ChangeType[];
};

/**
 * Events after the cursor, oldest first, that the caller may see. Always returns a cursor to continue
 * from, also when no event was visible, so a poller never re-reads hidden events.
 */
export async function listChanges(
  db: Database,
  principal: Principal,
  input: ListChangesInput,
  appUrl = env.APP_URL,
): Promise<{ events: ChangeEventView[]; cursor: string; hasMore: boolean }> {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);
  const after = input.after && /^\d+$/.test(input.after) ? Number(input.after) : 0;
  if (!hasScope(principal, "wiki:read")) return { events: [], cursor: String(after), hasMore: false };

  const scanned = await db
    .select()
    .from(changeEvent)
    .where(
      and(
        eq(changeEvent.organizationId, principal.organizationId),
        gt(changeEvent.seq, after),
        input.types?.length ? inArray(changeEvent.type, input.types) : undefined,
      ),
    )
    .orderBy(asc(changeEvent.seq))
    .limit(limit + 1);
  const page = scanned.slice(0, limit);
  // Personal spaces never produce events, so readable standard spaces and page restrictions are all that matter.
  const reader = await readerFor(
    db,
    principal,
    page.map((e) => e.pageId),
  );
  const events = page.flatMap((e) => {
    const visibility = visibilityOf(e, reader);
    return visibility === "hidden" ? [] : [viewOf(e, appUrl, visibility === "hint")];
  });
  const last = page.at(-1)?.seq ?? after;
  return {
    events,
    cursor: String(last),
    hasMore: scanned.length > limit,
  };
}

/** The newest cursor, for a client that wants only what happens from now on. */
export async function latestCursor(db: Database, principal: Principal): Promise<string> {
  const [row] = await db
    .select({ seq: sql<number | null>`max(${changeEvent.seq})` })
    .from(changeEvent)
    .where(eq(changeEvent.organizationId, principal.organizationId));
  return String(row?.seq ?? 0);
}

/** Drops events older than `days` (default 90): the feed is for keeping up, not an archive. */
export async function pruneChanges(db: Database, days = 90) {
  await db.delete(changeEvent).where(sql`${changeEvent.createdAt} < now() - make_interval(days => ${days})`);
}

const PRUNE_JOB = "changes.prune";
const DAY_MS = 86_400_000;

registerJobHandler(PRUNE_JOB, async (_payload, { db }) => {
  await pruneChanges(db);
  await enqueue(db, {
    kind: PRUNE_JOB,
    payload: {},
    runAt: new Date(Date.now() + DAY_MS),
    dedupeKey: PRUNE_JOB,
  });
});

/** Called at boot: makes sure the daily clean-up is queued (deduplicated). */
export async function schedulePruneChanges(db: Database) {
  await enqueue(db, {
    kind: PRUNE_JOB,
    payload: {},
    runAt: new Date(Date.now() + DAY_MS),
    dedupeKey: PRUNE_JOB,
  });
}
