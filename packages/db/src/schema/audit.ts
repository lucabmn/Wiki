import { index, jsonb, pgEnum, pgTable, text } from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";
import { createdAt, id } from "./types.ts";

export const auditActorType = pgEnum("audit_actor_type", ["user", "api_key", "oauth_client", "system"]);

/** Append-only. Never update or delete rows from application code. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    organizationId: text().references(() => organization.id, { onDelete: "cascade" }),
    actorType: auditActorType().notNull(),
    actorId: text(),
    actorLabel: text().notNull(),
    action: text().notNull(),
    targetType: text(),
    targetId: text(),
    targetLabel: text(),
    metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    ip: text(),
    userAgent: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_log_org_created_idx").on(t.organizationId, t.createdAt),
    // A person's own AI access log (their calls, newest first).
    index("audit_log_org_actor_created_idx").on(t.organizationId, t.actorId, t.createdAt),
  ],
);
