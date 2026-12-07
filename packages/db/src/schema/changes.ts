import {
  bigint,
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { createdAt, id, updatedAt } from "./types.ts";

/**
 * Append-only feed of changes in the shared wiki, for AI platforms that keep their own index: read through
 * `GET /api/v1/events` (filtered by what the caller can read) and pushed to webhooks. Ids and types only,
 * never titles or content; consumers fetch those with their own rights. Private notes never appear here.
 */
export const changeEvent = pgTable(
  "change_event",
  {
    /** Monotonic cursor. */
    seq: bigserial({ mode: "number" }).primaryKey(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** e.g. `page.updated`, `space.access_changed`. */
    type: text().notNull(),
    /** No foreign keys: the event outlives a deleted page. */
    pageId: text(),
    spaceId: text().notNull(),
    actorType: text().notNull(),
    actorLabel: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("change_event_org_seq_idx").on(t.organizationId, t.seq)],
);

/** An HTTPS endpoint of the workspace that receives change events, signed with its secret. */
export const webhook = pgTable(
  "webhook",
  {
    id: id(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    url: text().notNull(),
    description: text().notNull().default(""),
    /** Event types to send; empty = all. */
    events: jsonb().$type<string[]>().notNull().default([]),
    /** Signing secret, sealed with `@octavo/core/crypto`. Shown once when created or rotated. */
    secret: text().notNull(),
    enabled: boolean().notNull().default(true),
    /** Failed deliveries in a row (after retries); the webhook switches itself off at the limit. */
    failureCount: integer().notNull().default(0),
    disabledReason: text(),
    lastDeliveryAt: timestamp({ withTimezone: true }),
    lastStatus: integer(),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("webhook_org_idx").on(t.organizationId)],
);

/** One delivery attempt, kept for the settings screen (latest few per webhook). */
export const webhookDelivery = pgTable(
  "webhook_delivery",
  {
    id: id(),
    webhookId: text()
      .notNull()
      .references(() => webhook.id, { onDelete: "cascade" }),
    eventSeq: bigint({ mode: "number" }),
    eventType: text().notNull(),
    ok: boolean().notNull(),
    httpStatus: integer(),
    error: text(),
    durationMs: integer().notNull().default(0),
    attempt: integer().notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [index("webhook_delivery_webhook_idx").on(t.webhookId, t.createdAt)],
);
