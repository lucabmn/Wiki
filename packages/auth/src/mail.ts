import { env } from "@octavo/env";
import { createTransport, type Transporter } from "nodemailer";

export type Mail = { to: string; subject: string; text: string; html?: string };

let transport: Transporter | undefined;

/** Sends through SMTP_URL when configured; otherwise prints the mail to the console (dev). */
export async function sendMail(mail: Mail): Promise<void> {
  if (!env.SMTP_URL) {
    console.info(`\n[mail] To: ${mail.to}\n[mail] Subject: ${mail.subject}\n${mail.text}\n`);
    return;
  }
  transport ??= createTransport(env.SMTP_URL);
  await transport.sendMail({ from: env.MAIL_FROM, ...mail });
}

/** Plain transactional mail: one paragraph and one link. */
export function actionMail(body: string, actionLabel: string, url: string): Pick<Mail, "text" | "html"> {
  const safe = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return {
    text: `${body}\n\n${actionLabel}: ${url}\n`,
    html: `<p>${safe(body)}</p><p><a href="${safe(url)}">${safe(actionLabel)}</a></p>`,
  };
}
