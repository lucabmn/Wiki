import type { Database } from "@octavo/db";
import {
  inboxNotice,
  member,
  page,
  pageReadReceipt,
  pageReadRequest,
  type SpaceColor,
  space,
  user,
  userGroupMember,
} from "@octavo/db/schema";
import { and, asc, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { assert, assertAiMayWrite, canEditPage, type PageAccess, readablePageCondition } from "./access.ts";
import { appendAudit, type AuditEntry, type RequestMeta } from "./audit.ts";
import { conflict, invalid, notFound } from "./errors.ts";
import { assertSubjects, type Subject } from "./groups.ts";
import { notifyAboutPage } from "./notices.ts";
import { loadPage } from "./pages.ts";
import type { Principal } from "./principal.ts";
import { pageReaders } from "./people.ts";

/*
 * Read confirmations: editors of a shared page ask people to confirm that they read it, e.g. a policy.
 * Groups are resolved to people when asked. A request is for one version of the page; asking again after a
 * change raises it, and earlier confirmations no longer count. `updatedAt` of a request is when the open
 * people were last notified, so reminders cannot pile up.
 */

export const MAX_ASKED_SUBJECTS = 200;
export const REMIND_AFTER_MS = 24 * 60 * 60 * 1000;

type RequestRow = typeof pageReadRequest.$inferSelect;

export type MyReadRequest = {
  version: number;
  dueOn: string | null;
  requestedByName: string | null;
  /** When the caller confirmed this version; null: still open. */
  confirmedAt: Date | null;
};

export type ReadProgress = {
  version: number;
  dueOn: string | null;
  confirmed: number;
  /** People asked who can still read the page, and those who confirmed. */
  total: number;
  /** The page was edited after this version was sent out. */
  changedSince: boolean;
  /** From when open people can be reminded. */
  remindFrom: Date;
};

export type PageReadState = {
  /** The caller may ask people and see who confirmed. */
  canAsk: boolean;
  mine: MyReadRequest | null;
  /** Only for people who may ask. */
  progress: ReadProgress | null;
};

export type AskedPerson = {
  userId: string;
  name: string;
  email: string;
  image: string | null;
  confirmedAt: Date | null;
  /** Confirmed an older version, and is asked again. */
  confirmedBefore: Date | null;
  canRead: boolean;
};

const mayAsk = (principal: Principal, access: PageAccess) =>
  access.space.kind === "standard" && canEditPage(access, principal);

async function requestOf(db: Database, pageId: string): Promise<RequestRow | null> {
  const [row] = await db.select().from(pageReadRequest).where(eq(pageReadRequest.pageId, pageId)).limit(1);
  return row ?? null;
}

/** Everyone asked: open people first, then by name. */
async function askedPeople(db: Database, request: RequestRow): Promise<AskedPerson[]> {
  const rows = await db
    .select({
      userId: user.id,
      name: user.name,
      email: user.email,
      image: user.image,
      version: pageReadReceipt.version,
      readAt: pageReadReceipt.readAt,
    })
    .from(pageReadReceipt)
    .innerJoin(user, eq(user.id, pageReadReceipt.userId))
    .where(eq(pageReadReceipt.pageId, request.pageId))
    .orderBy(asc(user.name), asc(user.id));
  const readers = new Set((await pageReaders(db, request.organizationId, request.pageId)).map((r) => r.id));
  const people = rows.map(({ version, readAt, ...person }): AskedPerson => {
    const current = version === request.version;
    return {
      ...person,
      confirmedAt: current ? readAt : null,
      confirmedBefore: current ? null : readAt,
      canRead: readers.has(person.userId),
    };
  });
  return [...people.filter((p) => !p.confirmedAt), ...people.filter((p) => p.confirmedAt)];
}

const isOpen = (p: AskedPerson) => !p.confirmedAt && p.canRead;

const progressOf = (request: RequestRow, people: AskedPerson[], pageVersion: number): ReadProgress => ({
  version: request.version,
  dueOn: request.dueOn,
  confirmed: people.filter((p) => p.confirmedAt).length,
  total: people.filter((p) => p.confirmedAt || p.canRead).length,
  changedSince: pageVersion > request.version,
  remindFrom: new Date(request.updatedAt.getTime() + REMIND_AFTER_MS),
});

/** What the page shows the caller: their own open or given confirmation, and the progress for editors. */
export async function pageReadState(
  db: Database,
  principal: Principal,
  pageId: string,
): Promise<PageReadState> {
  const access = await loadPage(db, principal, pageId);
  const canAsk = mayAsk(principal, access);
  const request = await requestOf(db, pageId);
  if (!request) return { canAsk, mine: null, progress: null };
  const [mine] = await db
    .select({
      version: pageReadReceipt.version,
      readAt: pageReadReceipt.readAt,
      requestedByName: user.name,
    })
    .from(pageReadReceipt)
    .leftJoin(user, eq(user.id, request.requestedBy ?? ""))
    .where(and(eq(pageReadReceipt.pageId, pageId), eq(pageReadReceipt.userId, principal.userId)))
    .limit(1);
  return {
    canAsk,
    mine: mine
      ? {
          version: request.version,
          dueOn: request.dueOn,
          requestedByName: mine.requestedByName,
          confirmedAt: mine.version === request.version ? mine.readAt : null,
        }
      : null,
    progress: canAsk ? progressOf(request, await askedPeople(db, request), access.page.version) : null,
  };
}

/** The page, for someone who may ask others to read it. */
async function loadForAsking(db: Database, principal: Principal, pageId: string, write = true) {
  const access = await loadPage(db, principal, pageId);
  if (access.space.kind !== "standard")
    throw invalid("read_request.private_note", "Private notes are only visible to you.");
  if (write) await assertAiMayWrite(db, principal, access.space);
  assert(
    canEditPage(access, principal),
    "read_request.not_allowed",
    "Only people who can edit this page can ask others to confirm that they read it.",
  );
  return access;
}

async function loadRequest(db: Database, principal: Principal, pageId: string, write = true) {
  const access = await loadForAsking(db, principal, pageId, write);
  const request = await requestOf(db, pageId);
  if (!request) throw notFound("read_request");
  return { access, request };
}

/** Who was asked and who confirmed, for people who may edit the page. */
export async function readRequestPeople(
  db: Database,
  principal: Principal,
  pageId: string,
): Promise<ReadProgress & { people: AskedPerson[] }> {
  const { access, request } = await loadRequest(db, principal, pageId, false);
  const people = await askedPeople(db, request);
  return { ...progressOf(request, people, access.page.version), people };
}

const audit = (
  db: Database,
  principal: Principal,
  access: PageAccess,
  action: string,
  metadata: AuditEntry["metadata"],
  meta?: RequestMeta,
) =>
  appendAudit(
    db,
    principal,
    {
      action,
      target: { type: "page", id: access.page.id, label: access.page.title },
      ...(metadata ? { metadata } : {}),
    },
    meta,
  );

async function actorName(db: Database, principal: Principal) {
  const [row] = await db.select({ name: user.name }).from(user).where(eq(user.id, principal.userId)).limit(1);
  return { id: principal.userId, name: row?.name ?? principal.actorLabel };
}

const notify = async (
  db: Database,
  principal: Principal,
  pageId: string,
  userIds: string[],
  dueOn: string | null,
) =>
  notifyAboutPage(db, {
    organizationId: principal.organizationId,
    kind: "read.requested",
    pageId,
    actor: await actorName(db, principal),
    userIds,
    ...(dueOn ? { dueOn } : {}),
  });

export type AskToReadInput = {
  subjects: Subject[];
  /** Everyone who can read the page right now, except the caller. */
  everyone?: boolean;
  /** Calendar day; null removes it, absent keeps what is set. */
  dueOn?: string | null;
};

export type AskToReadResult = {
  /** People newly asked. */
  asked: number;
  /** Chosen, but unable to open the page: they were not asked. */
  cannotRead: { userId: string; name: string }[];
};

/**
 * Asks people to confirm the page, or adds people to the request that is there. Whoever asks is left out of
 * groups and "everyone", and asked only when named directly.
 */
export async function askToRead(
  db: Database,
  principal: Principal,
  pageId: string,
  input: AskToReadInput,
  meta?: RequestMeta,
): Promise<AskToReadResult> {
  const access = await loadForAsking(db, principal, pageId);
  await assertSubjects(db, principal.organizationId, input.subjects);
  const groupIds = input.subjects.filter((s) => s.type === "group").map((s) => s.id);
  const viaGroup = groupIds.length
    ? await db
        .selectDistinct({ userId: userGroupMember.userId })
        .from(userGroupMember)
        .innerJoin(
          member,
          and(eq(member.userId, userGroupMember.userId), eq(member.organizationId, principal.organizationId)),
        )
        .where(inArray(userGroupMember.groupId, groupIds))
    : [];
  const readers = await pageReaders(db, principal.organizationId, pageId);
  const wanted = new Set([
    ...viaGroup.map((m) => m.userId),
    ...(input.everyone ? readers.map((r) => r.id) : []),
  ]);
  wanted.delete(principal.userId);
  for (const s of input.subjects) if (s.type === "user") wanted.add(s.id);

  const canRead = new Set(readers.map((r) => r.id));
  const allowed = [...wanted].filter((id) => canRead.has(id));
  const blocked = [...wanted].filter((id) => !canRead.has(id));
  const cannotRead = blocked.length
    ? await db
        .select({ userId: user.id, name: user.name })
        .from(user)
        .where(inArray(user.id, blocked))
        .orderBy(asc(user.name))
    : [];
  if (!allowed.length)
    throw invalid("read_request.nobody", "None of these people can open this page.", {
      names: cannotRead.map((p) => p.name),
    });

  const before = await requestOf(db, pageId);
  const { request, added } = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(pageReadRequest)
      .values({
        pageId,
        organizationId: principal.organizationId,
        version: access.page.version,
        dueOn: input.dueOn ?? null,
        requestedBy: principal.userId,
      })
      .onConflictDoUpdate({
        target: pageReadRequest.pageId,
        set: {
          dueOn: input.dueOn === undefined ? sql`${pageReadRequest.dueOn}` : input.dueOn,
          updatedAt: sql`${pageReadRequest.updatedAt}`,
        },
      })
      .returning();
    if (!row) throw new Error("Read request upsert returned no row");
    const inserted = await tx
      .insert(pageReadReceipt)
      .values(allowed.map((userId) => ({ pageId, userId, organizationId: principal.organizationId })))
      .onConflictDoNothing()
      .returning({ userId: pageReadReceipt.userId });
    return { request: row, added: inserted.map((r) => r.userId) };
  });
  await notify(db, principal, pageId, added, request.dueOn);
  await audit(
    db,
    principal,
    access,
    before ? "read_request.update" : "read_request.create",
    { people: added.length, version: request.version, dueOn: request.dueOn },
    meta,
  );
  return { asked: added.length, cannotRead };
}

/** After a change: everyone confirms again, now the current version. */
export async function renewReadRequest(
  db: Database,
  principal: Principal,
  pageId: string,
  input: { dueOn?: string | null } = {},
  meta?: RequestMeta,
): Promise<{ asked: number }> {
  const { access, request } = await loadRequest(db, principal, pageId);
  if (access.page.version <= request.version) {
    throw invalid("read_request.unchanged", "The page has not changed since people were asked.");
  }
  const dueOn = input.dueOn === undefined ? request.dueOn : input.dueOn;
  const [renewed] = await db
    .update(pageReadRequest)
    .set({ version: access.page.version, dueOn, requestedBy: principal.userId, updatedAt: new Date() })
    .where(and(eq(pageReadRequest.pageId, pageId), eq(pageReadRequest.version, request.version)))
    .returning();
  if (!renewed) throw invalid("read_request.unchanged", "Someone else just asked everyone again.");
  const open = (await askedPeople(db, renewed)).filter(isOpen).map((p) => p.userId);
  await notify(db, principal, pageId, open, dueOn);
  await audit(
    db,
    principal,
    access,
    "read_request.renew",
    { people: open.length, version: renewed.version, dueOn },
    meta,
  );
  return { asked: open.length };
}

/** Notifies the open people again, at most once a day (asking them counts). */
export async function remindToRead(
  db: Database,
  principal: Principal,
  pageId: string,
  meta?: RequestMeta,
  now: Date = new Date(),
): Promise<{ reminded: number }> {
  const { access, request } = await loadRequest(db, principal, pageId);
  const open = (await askedPeople(db, request)).filter(isOpen).map((p) => p.userId);
  if (!open.length) return { reminded: 0 };
  // The condition decides, so two people clicking at once send one reminder.
  const [due] = await db
    .update(pageReadRequest)
    .set({ updatedAt: now })
    .where(
      and(
        eq(pageReadRequest.pageId, pageId),
        lte(pageReadRequest.updatedAt, new Date(now.getTime() - REMIND_AFTER_MS)),
      ),
    )
    .returning({ pageId: pageReadRequest.pageId });
  if (!due) {
    throw conflict("read_request.reminded_today", "People were notified less than a day ago.", {
      from: new Date(request.updatedAt.getTime() + REMIND_AFTER_MS).toISOString(),
    });
  }
  await notify(db, principal, pageId, open, request.dueOn);
  await audit(db, principal, access, "read_request.remind", { people: open.length }, meta);
  return { reminded: open.length };
}

const pageNotices = (principal: Principal, pageId: string) =>
  and(
    eq(inboxNotice.organizationId, principal.organizationId),
    eq(inboxNotice.kind, "read.requested"),
    sql`${inboxNotice.data} ->> 'pageId' = ${pageId}`,
  );

/** Ends the request. The confirmations go with it; the audit log keeps each of them. */
export async function removeReadRequest(
  db: Database,
  principal: Principal,
  pageId: string,
  meta?: RequestMeta,
): Promise<void> {
  const { access, request } = await loadRequest(db, principal, pageId);
  await db.transaction(async (tx) => {
    await tx.delete(pageReadRequest).where(eq(pageReadRequest.pageId, pageId));
    await tx.delete(inboxNotice).where(pageNotices(principal, pageId));
  });
  await audit(db, principal, access, "read_request.remove", { version: request.version }, meta);
}

/** The caller confirms for themselves that they read the page; in the browser only, never through an AI. */
export async function confirmRead(
  db: Database,
  principal: Principal,
  pageId: string,
  input: { version: number },
  meta?: RequestMeta,
): Promise<{ confirmedAt: Date }> {
  assert(
    principal.via === "session",
    "api.browser_only",
    "People confirm what they read themselves, in Octavo in the browser.",
  );
  const access = await loadPage(db, principal, pageId);
  const request = await requestOf(db, pageId);
  const mine = and(eq(pageReadReceipt.pageId, pageId), eq(pageReadReceipt.userId, principal.userId));
  const [receipt] = request ? await db.select().from(pageReadReceipt).where(mine).limit(1) : [];
  if (!request || !receipt)
    throw invalid("read_request.not_asked", "Nobody asked you to confirm this page, or no longer does.");
  if (input.version !== request.version) {
    throw conflict("read_request.outdated", "The page changed. Read the latest version, then confirm it.");
  }
  if (receipt.version === request.version && receipt.readAt) return { confirmedAt: receipt.readAt };
  const confirmedAt = new Date();
  await db.update(pageReadReceipt).set({ version: request.version, readAt: confirmedAt }).where(mine);
  await db
    .update(inboxNotice)
    .set({ readAt: confirmedAt, updatedAt: sql`${inboxNotice.updatedAt}` })
    .where(
      and(
        pageNotices(principal, pageId),
        eq(inboxNotice.userId, principal.userId),
        isNull(inboxNotice.readAt),
      ),
    );
  await audit(
    db,
    principal,
    access,
    "read_request.confirm",
    { version: request.version, pageVersion: access.page.version },
    meta,
  );
  return { confirmedAt };
}

export type OpenReadRequest = {
  pageId: string;
  title: string;
  icon: string | null;
  spaceName: string;
  spaceIcon: string;
  spaceColor: SpaceColor;
  dueOn: string | null;
  requestedByName: string | null;
  requestedAt: Date;
};

/** Pages the caller still has to confirm, the most urgent first. */
export async function myOpenReadRequests(
  db: Database,
  principal: Principal,
  limit = 5,
): Promise<{ items: OpenReadRequest[]; total: number }> {
  const rows = await db
    .select({
      pageId: page.id,
      title: page.title,
      icon: page.icon,
      spaceName: space.name,
      spaceIcon: space.icon,
      spaceColor: space.color,
      dueOn: pageReadRequest.dueOn,
      requestedByName: user.name,
      requestedAt: pageReadRequest.updatedAt,
      total: sql<number>`(count(*) over ())::int`,
    })
    .from(pageReadReceipt)
    .innerJoin(pageReadRequest, eq(pageReadRequest.pageId, pageReadReceipt.pageId))
    .innerJoin(page, eq(page.id, pageReadReceipt.pageId))
    .innerJoin(space, eq(space.id, page.spaceId))
    .leftJoin(user, eq(user.id, pageReadRequest.requestedBy))
    .where(
      and(
        eq(pageReadReceipt.organizationId, principal.organizationId),
        eq(pageReadReceipt.userId, principal.userId),
        sql`${pageReadReceipt.version} is distinct from ${pageReadRequest.version}`,
        isNull(page.deletedAt),
        readablePageCondition(principal),
      ),
    )
    .orderBy(sql`${pageReadRequest.dueOn} asc nulls last`, desc(pageReadRequest.updatedAt))
    .limit(Math.min(Math.max(limit, 1), 50));
  return { items: rows.map(({ total: _total, ...row }) => row), total: rows[0]?.total ?? 0 };
}
