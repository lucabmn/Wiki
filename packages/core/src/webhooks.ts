import { createHmac, randomBytes } from "node:crypto";
import { assertSafeOutbound, UnsafeUrlError } from "@octavo/auth/ssrf";
import type { Database } from "@octavo/db";
import { changeEvent, webhook, webhookDelivery } from "@octavo/db/schema";
import { env } from "@octavo/env";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { assert, canManageWorkspace } from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import {
  CHANGE_TYPES,
  type ChangeEventView,
  type ChangeType,
  viewOf,
  WEBHOOK_DELIVERY_JOB,
} from "./changes.ts";
import { open, seal } from "./crypto.ts";
import { DomainError, invalid, notFound } from "./errors.ts";
import { registerJobHandler } from "./jobs/queue.ts";
import type { Principal } from "./principal.ts";

/*
 * Webhooks push the change feed to an AI platform (or anything else) the workspace runs. Bodies carry ids
 * and types only; the receiver fetches content through the API with its own credentials. Every request is
 * signed: `Octavo-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>" with the secret>`.
 */

export const MAX_WEBHOOKS = 10;
/** Failed deliveries in a row (each after its retries) before a webhook turns itself off. */
export const DISABLE_AFTER_FAILURES = 15;
const TIMEOUT_MS = 10_000;
const KEEP_DELIVERIES = 50;

const SECRET_PREFIX = "whsec_";
const newSecret = () => `${SECRET_PREFIX}${randomBytes(24).toString("base64url")}`;

export type WebhookEventBody = {
  id: string;
  type: ChangeType | "ping";
  createdAt: string;
  workspaceId: string;
} & {
  data: Omit<ChangeEventView, "id" | "type" | "occurredAt"> | { message: string };
};

/** `t=…,v1=…` for a body; receivers recompute it and compare in constant time. */
export function signatureHeader(secret: string, body: string, timestamp = Math.floor(Date.now() / 1000)) {
  const mac = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v1=${mac}`;
}

function assertAdmin(principal: Principal) {
  assert(principal.via === "session", "api.browser_only", "Manage webhooks in Octavo in your browser.");
  assert(canManageWorkspace(principal), "access.admin_only", "Only workspace admins can manage webhooks.");
}

const outbound = () => ({ trustedOrigins: env.WEBHOOK_TRUSTED_ORIGINS });

async function checkUrl(raw: string, resolve?: (host: string) => Promise<string[]>): Promise<string> {
  try {
    return (await assertSafeOutbound(raw.trim(), outbound(), "webhook", resolve)).toString();
  } catch (error) {
    if (!(error instanceof UnsafeUrlError)) throw error;
    // The shared guard names the SSO variable; webhooks have their own.
    const message = error.message.replace(
      "AUTH_TRUSTED_IDP_ORIGINS if this identity provider runs",
      "WEBHOOK_TRUSTED_ORIGINS if it runs",
    );
    const details = "setting" in error.details ? { setting: "WEBHOOK_TRUSTED_ORIGINS" } : {};
    throw new DomainError("INVALID", message, { ...error.details, ...details }, error.reason);
  }
}

function eventsOf(events: string[] | undefined): ChangeType[] {
  const list = [...new Set(events ?? [])];
  for (const e of list) {
    if (!(CHANGE_TYPES as readonly string[]).includes(e))
      throw invalid("webhook.event_unknown", `Unknown event type "${e}".`, { event: e });
  }
  return list as ChangeType[];
}

const publicColumns = {
  id: webhook.id,
  url: webhook.url,
  description: webhook.description,
  events: webhook.events,
  enabled: webhook.enabled,
  failureCount: webhook.failureCount,
  disabledReason: webhook.disabledReason,
  lastDeliveryAt: webhook.lastDeliveryAt,
  lastStatus: webhook.lastStatus,
  createdAt: webhook.createdAt,
};

export type WebhookSummary = {
  [K in keyof typeof publicColumns]: (typeof webhook.$inferSelect)[K];
};

export async function listWebhooks(db: Database, principal: Principal): Promise<WebhookSummary[]> {
  assertAdmin(principal);
  return db
    .select(publicColumns)
    .from(webhook)
    .where(eq(webhook.organizationId, principal.organizationId))
    .orderBy(webhook.createdAt);
}

export type WebhookInput = { url: string; description?: string; events?: string[] };

/** Creates a webhook; the signing secret is returned this once. */
export async function createWebhook(
  db: Database,
  principal: Principal,
  input: WebhookInput,
  meta?: RequestMeta,
  resolve?: (host: string) => Promise<string[]>,
): Promise<{ webhook: WebhookSummary; secret: string }> {
  assertAdmin(principal);
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(webhook)
    .where(eq(webhook.organizationId, principal.organizationId));
  if (n >= MAX_WEBHOOKS)
    throw invalid("webhook.too_many", `A workspace can have at most ${MAX_WEBHOOKS} webhooks.`, {
      max: MAX_WEBHOOKS,
    });
  const url = await checkUrl(input.url, resolve);
  const secret = newSecret();
  const [row] = await db
    .insert(webhook)
    .values({
      organizationId: principal.organizationId,
      url,
      description: (input.description ?? "").trim().slice(0, 200),
      events: eventsOf(input.events),
      secret: seal(secret),
      createdBy: principal.userId,
    })
    .returning(publicColumns);
  if (!row) throw new Error("Webhook insert returned no row");
  await appendAudit(
    db,
    principal,
    { action: "webhook.create", target: { type: "webhook", id: row.id, label: url } },
    meta,
  );
  return { webhook: row, secret };
}

async function own(db: Database, principal: Principal, id: string) {
  const [row] = await db
    .select()
    .from(webhook)
    .where(and(eq(webhook.id, id), eq(webhook.organizationId, principal.organizationId)))
    .limit(1);
  if (!row) throw notFound("webhook");
  return row;
}

export async function updateWebhook(
  db: Database,
  principal: Principal,
  id: string,
  input: Partial<WebhookInput> & { enabled?: boolean },
  meta?: RequestMeta,
  resolve?: (host: string) => Promise<string[]>,
): Promise<WebhookSummary> {
  assertAdmin(principal);
  const current = await own(db, principal, id);
  const values = {
    ...(input.url !== undefined ? { url: await checkUrl(input.url, resolve) } : {}),
    ...(input.description !== undefined ? { description: input.description.trim().slice(0, 200) } : {}),
    ...(input.events !== undefined ? { events: eventsOf(input.events) } : {}),
    // Turning it on again starts a fresh failure count.
    ...(input.enabled !== undefined
      ? { enabled: input.enabled, ...(input.enabled ? { failureCount: 0, disabledReason: null } : {}) }
      : {}),
  };
  const [row] = await db.update(webhook).set(values).where(eq(webhook.id, id)).returning(publicColumns);
  if (!row) throw notFound("webhook");
  await appendAudit(
    db,
    principal,
    {
      action: "webhook.update",
      target: { type: "webhook", id, label: row.url },
      metadata: { ...values, ...(values.url ? { previousUrl: current.url } : {}) },
    },
    meta,
  );
  return row;
}

export async function rotateWebhookSecret(
  db: Database,
  principal: Principal,
  id: string,
  meta?: RequestMeta,
) {
  assertAdmin(principal);
  const current = await own(db, principal, id);
  const secret = newSecret();
  await db
    .update(webhook)
    .set({ secret: seal(secret) })
    .where(eq(webhook.id, id));
  await appendAudit(
    db,
    principal,
    { action: "webhook.rotate_secret", target: { type: "webhook", id, label: current.url } },
    meta,
  );
  return { secret };
}

export async function deleteWebhook(db: Database, principal: Principal, id: string, meta?: RequestMeta) {
  assertAdmin(principal);
  const current = await own(db, principal, id);
  await db.delete(webhook).where(eq(webhook.id, id));
  await appendAudit(
    db,
    principal,
    { action: "webhook.delete", target: { type: "webhook", id, label: current.url } },
    meta,
  );
}

export async function listDeliveries(db: Database, principal: Principal, id: string, limit = 20) {
  assertAdmin(principal);
  await own(db, principal, id);
  return db
    .select()
    .from(webhookDelivery)
    .where(eq(webhookDelivery.webhookId, id))
    .orderBy(desc(webhookDelivery.createdAt))
    .limit(Math.min(limit, KEEP_DELIVERIES));
}

export type DeliveryOutcome = {
  ok: boolean;
  status: number | null;
  error: string | null;
  durationMs: number;
};

export type DeliverOptions = {
  fetch?: typeof fetch;
  resolve?: (host: string) => Promise<string[]>;
};

/** One signed POST. Never follows redirects; 2xx is success. */
export async function postSigned(
  url: string,
  secret: string,
  body: WebhookEventBody,
  options: DeliverOptions = {},
): Promise<DeliveryOutcome> {
  const started = Date.now();
  const json = JSON.stringify(body);
  try {
    // Checked again at send time: DNS may point somewhere else now.
    const target = await checkUrl(url, options.resolve);
    const response = await (options.fetch ?? fetch)(target, {
      method: "POST",
      redirect: "manual",
      headers: {
        "content-type": "application/json",
        "user-agent": "Octavo-Webhooks/1",
        "octavo-event-id": body.id,
        "octavo-event-type": body.type,
        "octavo-signature": signatureHeader(secret, json),
      },
      body: json,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => undefined);
    const ok = response.status >= 200 && response.status < 300;
    return {
      ok,
      status: response.status,
      error: ok ? null : `HTTP ${response.status}`,
      durationMs: Date.now() - started,
    };
  } catch (error) {
    const message =
      error instanceof Error && error.name === "TimeoutError"
        ? `No answer within ${TIMEOUT_MS / 1000} seconds`
        : error instanceof Error
          ? error.message
          : String(error);
    return { ok: false, status: null, error: message.slice(0, 500), durationMs: Date.now() - started };
  }
}

async function logDelivery(
  db: Database,
  hook: typeof webhook.$inferSelect,
  event: { seq: number | null; type: string },
  outcome: DeliveryOutcome,
  attempt: number,
) {
  await db.insert(webhookDelivery).values({
    webhookId: hook.id,
    eventSeq: event.seq,
    eventType: event.type,
    ok: outcome.ok,
    httpStatus: outcome.status,
    error: outcome.error,
    durationMs: outcome.durationMs,
    attempt,
  });
  // Keep the newest few per webhook.
  const old = await db
    .select({ id: webhookDelivery.id })
    .from(webhookDelivery)
    .where(eq(webhookDelivery.webhookId, hook.id))
    .orderBy(desc(webhookDelivery.createdAt))
    .offset(KEEP_DELIVERIES);
  if (old.length)
    await db.delete(webhookDelivery).where(
      inArray(
        webhookDelivery.id,
        old.map((o) => o.id),
      ),
    );
}

/** Sends a `ping` so an admin can check the receiver and its signature check. */
export async function sendTestEvent(
  db: Database,
  principal: Principal,
  id: string,
  options: DeliverOptions = {},
) {
  assertAdmin(principal);
  const hook = await own(db, principal, id);
  const body: WebhookEventBody = {
    id: `ping_${randomBytes(6).toString("hex")}`,
    type: "ping",
    createdAt: new Date().toISOString(),
    workspaceId: principal.organizationId,
    data: { message: "Test event from Octavo." },
  };
  const outcome = await postSigned(hook.url, open<string>(hook.secret), body, options);
  await logDelivery(db, hook, { seq: null, type: "ping" }, outcome, 1);
  await db
    .update(webhook)
    .set({ lastDeliveryAt: new Date(), lastStatus: outcome.status })
    .where(eq(webhook.id, hook.id));
  return outcome;
}

let deliverOptions: DeliverOptions = {};
/** Tests swap fetch and DNS for the job handler. */
export function setDeliverOptions(options: DeliverOptions) {
  deliverOptions = options;
}

registerJobHandler<{ webhookId: string; seq: number; hint?: boolean }>(
  WEBHOOK_DELIVERY_JOB,
  async (payload, { db, job }) => {
    const [hook] = await db.select().from(webhook).where(eq(webhook.id, payload.webhookId)).limit(1);
    if (!hook || !hook.enabled) return { skipped: true };
    const [event] = await db.select().from(changeEvent).where(eq(changeEvent.seq, payload.seq)).limit(1);
    // Gone with a permanently deleted restricted page: nothing to tell.
    if (!event) return { skipped: true };
    const view = viewOf(event, env.APP_URL, payload.hint === true);
    const { id, type, occurredAt, ...data } = view;
    const body: WebhookEventBody = {
      id,
      type,
      createdAt: occurredAt.toISOString(),
      workspaceId: event.organizationId,
      data,
    };
    // Counted when the job was claimed.
    const attempt = job.attempts;
    const outcome = await postSigned(hook.url, open<string>(hook.secret), body, deliverOptions);
    await logDelivery(db, hook, { seq: event.seq, type: event.type }, outcome, attempt);
    const finalAttempt = attempt >= job.maxAttempts;
    if (outcome.ok) {
      await db
        .update(webhook)
        .set({ lastDeliveryAt: new Date(), lastStatus: outcome.status, failureCount: 0 })
        .where(eq(webhook.id, hook.id));
      return { status: outcome.status };
    }
    await db
      .update(webhook)
      .set({ lastDeliveryAt: new Date(), lastStatus: outcome.status })
      .where(eq(webhook.id, hook.id));
    if (finalAttempt) {
      // Count a delivery as failed once all its retries are used up; switch off at the limit.
      const [updated] = await db
        .update(webhook)
        .set({ failureCount: sql`${webhook.failureCount} + 1` })
        .where(eq(webhook.id, hook.id))
        .returning({ failureCount: webhook.failureCount });
      if ((updated?.failureCount ?? 0) >= DISABLE_AFTER_FAILURES) {
        await db
          .update(webhook)
          .set({
            enabled: false,
            disabledReason: `Turned off after ${DISABLE_AFTER_FAILURES} failed deliveries in a row (last: ${outcome.error}).`,
          })
          .where(and(eq(webhook.id, hook.id), eq(webhook.enabled, true)));
      }
    }
    throw new Error(outcome.error ?? "Delivery failed");
  },
);
