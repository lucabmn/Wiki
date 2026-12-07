import type { Database } from "@octavo/db";
import { auditLog } from "@octavo/db/schema";
import { and, desc, eq, lt } from "drizzle-orm";
import { assert, canManageWorkspace } from "./access.ts";
import type { Principal } from "./principal.ts";

export type RequestMeta = { ip?: string | null; userAgent?: string | null };

export type AuditEntry = {
  action: string;
  target?: { type: string; id: string; label?: string | null };
  metadata?: Record<string, unknown>;
};

const ACTOR_TYPE = { session: "user", api_key: "api_key", oauth: "oauth_client" } as const;

/** Appends one row. Audit rows are never updated or deleted by the application. */
export async function appendAudit(
  db: Database,
  principal: Principal | null,
  entry: AuditEntry,
  meta: RequestMeta = {},
  organizationId?: string,
): Promise<void> {
  await db.insert(auditLog).values({
    organizationId: principal?.organizationId ?? organizationId ?? null,
    actorType: principal ? ACTOR_TYPE[principal.via] : "system",
    actorId: principal?.userId ?? null,
    actorLabel: principal?.actorLabel ?? "System",
    action: entry.action,
    targetType: entry.target?.type ?? null,
    targetId: entry.target?.id ?? null,
    targetLabel: entry.target?.label ?? null,
    metadata: entry.metadata ?? {},
    ip: meta.ip ?? null,
    userAgent: meta.userAgent ?? null,
  });
}

export async function listAudit(
  db: Database,
  principal: Principal,
  options: { limit?: number; before?: Date } = {},
) {
  assert(canManageWorkspace(principal), "access.admin_only", "Only workspace admins can read the audit log.");
  const limit = Math.min(options.limit ?? 50, 200);
  const rows = await db
    .select()
    .from(auditLog)
    .where(
      and(
        eq(auditLog.organizationId, principal.organizationId),
        options.before ? lt(auditLog.createdAt, options.before) : undefined,
      ),
    )
    .orderBy(desc(auditLog.createdAt))
    .limit(limit + 1);
  return {
    items: rows.slice(0, limit),
    nextBefore: rows.length > limit ? (rows[limit - 1]?.createdAt ?? null) : null,
  };
}
