import { sendNoticeMail } from "@octavo/auth/notice-mail";
import type { Database } from "@octavo/db";
import { inboxNotice, memberSettings, page, user } from "@octavo/db/schema";
import { and, eq, isNull, sql } from "drizzle-orm";
import { assert } from "./access.ts";
import { mentionedPeople, tasksOf } from "./chips.ts";
import { registerJobHandler } from "./jobs/queue.ts";
import { NOTICE_MAIL_JOB } from "./notice-mail-queue.ts";
import { type PageNoticeData, type PageNoticeKind, pageNoticeLink } from "./notices.ts";
import { pageReaders } from "./people.ts";
import type { Principal } from "./principal.ts";

/**
 * Mails one notice, if it still counts: unread, mails wanted, the page readable, and for mentions and tasks
 * the person still named in it. The mail says who, which page and where, never what the page says.
 */
export async function mailNotice(db: Database, noticeId: string): Promise<boolean> {
  const [row] = await db
    .select({
      notice: inboxNotice,
      title: page.title,
      content: page.content,
      email: user.email,
      locale: user.locale,
      wanted: sql<boolean>`coalesce(${memberSettings.emailNotices}, true)`,
    })
    .from(inboxNotice)
    .innerJoin(user, eq(user.id, inboxNotice.userId))
    .innerJoin(page, and(sql`${page.id} = ${inboxNotice.data} ->> 'pageId'`, isNull(page.deletedAt)))
    .leftJoin(
      memberSettings,
      and(
        eq(memberSettings.organizationId, inboxNotice.organizationId),
        eq(memberSettings.userId, inboxNotice.userId),
      ),
    )
    .where(and(eq(inboxNotice.id, noticeId), isNull(inboxNotice.readAt)))
    .limit(1);
  if (!row?.wanted) return false;
  const { notice, content } = row;
  const kind = notice.kind as PageNoticeKind;
  const data = notice.data as PageNoticeData;
  if (kind === "page.mention" && !data.inComment && !mentionedPeople(content).includes(notice.userId))
    return false;
  if (
    kind === "task.assigned" &&
    !tasksOf(content).some((task) => task.assigneeId === notice.userId && !task.done)
  )
    return false;
  const [reader] = await pageReaders(db, notice.organizationId, data.pageId, { ids: [notice.userId] });
  if (!reader) return false;
  await sendNoticeMail({
    to: row.email,
    locale: row.locale,
    kind,
    actor: data.actor,
    title: row.title,
    dueOn: data.dueOn,
    path: pageNoticeLink(kind, data),
  });
  return true;
}

registerJobHandler<{ noticeId: string }>(NOTICE_MAIL_JOB, ({ noticeId }, { db }) => mailNotice(db, noticeId));

const own = (principal: Principal) =>
  and(
    eq(memberSettings.organizationId, principal.organizationId),
    eq(memberSettings.userId, principal.userId),
  );
const inBrowser = (principal: Principal) =>
  assert(principal.via === "session", "api.browser_only", "Change notifications in Octavo in your browser.");

export type NotificationSettings = { emailNotices: boolean };

/** The person's own notification settings in this workspace. */
export async function getNotificationSettings(
  db: Database,
  principal: Principal,
): Promise<NotificationSettings> {
  inBrowser(principal);
  const [row] = await db
    .select({ emailNotices: memberSettings.emailNotices })
    .from(memberSettings)
    .where(own(principal))
    .limit(1);
  return { emailNotices: row?.emailNotices ?? true };
}

export async function setNotificationSettings(
  db: Database,
  principal: Principal,
  input: NotificationSettings,
): Promise<NotificationSettings> {
  inBrowser(principal);
  const values = { emailNotices: input.emailNotices };
  await db
    .insert(memberSettings)
    .values({ organizationId: principal.organizationId, userId: principal.userId, ...values })
    .onConflictDoUpdate({
      target: [memberSettings.organizationId, memberSettings.userId],
      set: { ...values, updatedAt: new Date() },
    });
  return values;
}
