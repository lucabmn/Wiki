import type { Database } from "@octavo/db";
import { env } from "@octavo/env";
import { enqueue } from "./jobs/queue.ts";

export const NOTICE_MAIL_JOB = "notice.mail";
/** Time to see it in the app, or for the author to take it back. Serverless only runs jobs that are due. */
const DELAY_MS = 2 * 60_000;

/** Queues a mail per notice. Without SMTP there is nothing to send. */
export async function queueNoticeMail(db: Database, organizationId: string, noticeIds: string[]) {
  if (!env.SMTP_URL) return;
  for (const noticeId of noticeIds) {
    await enqueue(db, {
      kind: NOTICE_MAIL_JOB,
      payload: { noticeId },
      runAt: new Date(Date.now() + (env.isServerless ? 0 : DELAY_MS)),
      dedupeKey: `${NOTICE_MAIL_JOB}:${noticeId}`,
      organizationId,
      maxAttempts: 4,
    });
  }
}
