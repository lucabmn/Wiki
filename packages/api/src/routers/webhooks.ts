import { CHANGE_TYPES } from "@octavo/core/changes";
import {
  createWebhook,
  deleteWebhook,
  listDeliveries,
  listWebhooks,
  rotateWebhookSecret,
  sendTestEvent,
  updateWebhook,
} from "@octavo/core/webhooks";
import { z } from "zod";
import { adminProcedure } from "../procedures.ts";
import { IdSchema } from "../schemas.ts";

const tags = ["Webhooks"];

const WebhookSchema = z.object({
  id: z.string(),
  url: z.string(),
  description: z.string(),
  /** Empty: every event. */
  events: z.array(z.string()),
  enabled: z.boolean(),
  failureCount: z.number(),
  /** Set when Octavo switched the webhook off after failed deliveries. */
  disabledReason: z.string().nullable(),
  lastDeliveryAt: z.date().nullable(),
  lastStatus: z.number().nullable(),
  createdAt: z.date(),
});

const Fields = z.object({
  url: z.string().trim().min(1).max(2000),
  description: z.string().max(200).optional(),
  events: z.array(z.enum(CHANGE_TYPES)).max(CHANGE_TYPES.length).optional(),
});

const OutcomeSchema = z.object({
  ok: z.boolean(),
  status: z.number().nullable(),
  error: z.string().nullable(),
  durationMs: z.number(),
});

// Settings › API & webhooks. Admins in a browser session only (core checks again).
export const webhooksRouter = {
  list: adminProcedure
    .route({ method: "GET", path: "/webhooks", summary: "Webhooks of this workspace", tags })
    .output(z.array(WebhookSchema))
    .handler(({ context }) => listWebhooks(context.db, context.principal)),

  create: adminProcedure
    .route({ method: "POST", path: "/webhooks", summary: "Add a webhook (the secret is shown once)", tags })
    .input(Fields)
    .output(z.object({ webhook: WebhookSchema, secret: z.string() }))
    .handler(({ context, input }) => createWebhook(context.db, context.principal, input, context.meta)),

  update: adminProcedure
    .route({ method: "PATCH", path: "/webhooks/{id}", summary: "Change or switch a webhook on or off", tags })
    .input(Fields.partial().extend({ id: IdSchema, enabled: z.boolean().optional() }))
    .output(WebhookSchema)
    .handler(({ context, input: { id, ...input } }) =>
      updateWebhook(context.db, context.principal, id, input, context.meta),
    ),

  rotateSecret: adminProcedure
    .route({
      method: "POST",
      path: "/webhooks/{id}/rotate-secret",
      summary: "Replace the signing secret",
      tags,
    })
    .input(z.object({ id: IdSchema }))
    .output(z.object({ secret: z.string() }))
    .handler(({ context, input }) =>
      rotateWebhookSecret(context.db, context.principal, input.id, context.meta),
    ),

  remove: adminProcedure
    .route({ method: "DELETE", path: "/webhooks/{id}", summary: "Delete a webhook", tags })
    .input(z.object({ id: IdSchema }))
    .output(z.object({ ok: z.literal(true) }))
    .handler(async ({ context, input }) => {
      await deleteWebhook(context.db, context.principal, input.id, context.meta);
      return { ok: true as const };
    }),

  test: adminProcedure
    .route({ method: "POST", path: "/webhooks/{id}/test", summary: "Send a signed ping", tags })
    .input(z.object({ id: IdSchema }))
    .output(OutcomeSchema)
    .handler(({ context, input }) => sendTestEvent(context.db, context.principal, input.id)),

  deliveries: adminProcedure
    .route({ method: "GET", path: "/webhooks/{id}/deliveries", summary: "Recent deliveries", tags })
    .input(z.object({ id: IdSchema }))
    .output(
      z.array(
        z.object({
          id: z.string(),
          eventSeq: z.number().nullable(),
          eventType: z.string(),
          ok: z.boolean(),
          httpStatus: z.number().nullable(),
          error: z.string().nullable(),
          durationMs: z.number(),
          attempt: z.number(),
          createdAt: z.date(),
        }),
      ),
    )
    .handler(({ context, input }) => listDeliveries(context.db, context.principal, input.id)),
};
