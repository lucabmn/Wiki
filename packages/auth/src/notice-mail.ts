import { env } from "@octavo/env";
import { asLocale, DEFAULT_LOCALE, type Locale } from "@octavo/i18n/locale";
import { m } from "@octavo/i18n/messages";
import { actionMail, sendMail } from "./mail.ts";

export type NoticeMailKind = "page.mention" | "task.assigned" | "comment.new" | "read.requested";

type Text = (input: { actor: string; title: string }, options: { locale: Locale }) => string;
const TEXT: Record<NoticeMailKind, Text> = {
  "page.mention": m.notifications_mail_mention,
  "task.assigned": m.notifications_mail_task,
  "comment.new": m.notifications_mail_comment,
  "read.requested": m.notifications_mail_read,
};

const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

/** One Inbox notice as a mail in the recipient's language: who, which page, and the way there. */
export async function sendNoticeMail(input: {
  to: string;
  locale: unknown;
  kind: NoticeMailKind;
  actor: string;
  title: string;
  /** Calendar day, `2027-01-15`. */
  dueOn?: string | undefined;
  /** App path of the page. */
  path: string;
}): Promise<void> {
  const locale = asLocale(input.locale) ?? DEFAULT_LOCALE;
  const text = TEXT[input.kind](
    {
      actor: oneLine(input.actor),
      title: oneLine(input.title) || m.notifications_untitled({}, { locale }),
    },
    { locale },
  );
  const due = input.dueOn
    ? m.notifications_mail_due(
        {
          date: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
            new Date(`${input.dueOn}T00:00:00Z`),
          ),
        },
        { locale },
      )
    : "";
  await sendMail({
    to: input.to,
    subject: text,
    ...actionMail(
      `${text}.${due ? ` ${due}` : ""}`,
      m.notifications_mail_open({}, { locale }),
      `${env.APP_URL.replace(/\/+$/, "")}${input.path}`,
    ),
  });
}
