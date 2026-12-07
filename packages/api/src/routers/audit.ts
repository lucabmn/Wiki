import { appendAudit } from "@octavo/core/audit";
import type { Database } from "@octavo/db";
import { auditLog } from "@octavo/db/schema";
import { and, desc, eq, gte, ilike, lt, or, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { adminProcedure } from "../procedures.ts";

const ACTOR_TYPES = ["user", "api_key", "oauth_client", "system"] as const;

/** Action groups shown as one filter; each maps to dotted action prefixes. */
export const AUDIT_GROUPS = {
  sign_in: ["auth."],
  security: ["security."],
  members: ["member.", "group."],
  sso: ["sso."],
  content: ["page.", "space.", "comment.", "file."],
  ai: ["ai.", "proposal."],
  api: ["api_key.", "integration.", "oauth.", "webhook."],
  workspace: ["workspace.", "settings.", "search.", "audit."],
} as const;
type AuditGroup = keyof typeof AUDIT_GROUPS;
const GROUP_KEYS = Object.keys(AUDIT_GROUPS) as [AuditGroup, ...AuditGroup[]];

const AuditEntrySchema = z.object({
  id: z.string(),
  actorType: z.enum(ACTOR_TYPES),
  actorId: z.string().nullable(),
  actorLabel: z.string(),
  action: z.string(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  targetLabel: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  createdAt: z.date(),
});

const FilterSchema = z.object({
  actorType: z.enum(ACTOR_TYPES).optional(),
  group: z.enum(GROUP_KEYS).optional(),
  from: z.coerce.date().optional(),
  /** Exclusive upper bound. */
  to: z.coerce.date().optional(),
  q: z.string().trim().max(200).optional(),
});
type Filter = z.infer<typeof FilterSchema>;

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

function conditions(organizationId: string, filter: Filter): SQL[] {
  const where: SQL[] = [eq(auditLog.organizationId, organizationId)];
  if (filter.actorType) where.push(eq(auditLog.actorType, filter.actorType));
  if (filter.group) {
    const prefixes = AUDIT_GROUPS[filter.group].map((p) => ilike(auditLog.action, `${escapeLike(p)}%`));
    const any = or(...prefixes);
    if (any) where.push(any);
  }
  if (filter.from) where.push(gte(auditLog.createdAt, filter.from));
  if (filter.to) where.push(lt(auditLog.createdAt, filter.to));
  if (filter.q) {
    const pattern = `%${escapeLike(filter.q)}%`;
    const text = or(
      ilike(auditLog.actorLabel, pattern),
      ilike(auditLog.targetLabel, pattern),
      ilike(auditLog.action, pattern),
      ilike(auditLog.ip, pattern),
    );
    if (text) where.push(text);
  }
  return where;
}

/** Cursor = `<ISO time>|<id>` of the last row on the previous page (keyset, newest first). */
function parseCursor(cursor: string | undefined): { at: Date; id: string } | null {
  if (!cursor) return null;
  const [iso, id] = cursor.split("|");
  const at = new Date(iso ?? "");
  return id && !Number.isNaN(at.getTime()) ? { at, id } : null;
}

async function page(db: Database, organizationId: string, filter: Filter, limit: number, cursor?: string) {
  const where = conditions(organizationId, filter);
  const after = parseCursor(cursor);
  if (after) {
    where.push(
      sql`(${auditLog.createdAt}, ${auditLog.id}) < (${after.at.toISOString()}::timestamptz, ${after.id})`,
    );
  }
  const rows = await db
    .select()
    .from(auditLog)
    .where(and(...where))
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(limit + 1);
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    nextCursor: rows.length > limit && last ? `${last.createdAt.toISOString()}|${last.id}` : null,
  };
}

const CSV_LIMIT = 50_000;
const csvCell = (value: unknown) => {
  const text =
    value === null || value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);
  // Neutralise spreadsheet formulas, then quote.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
};

export const auditRouter = {
  list: adminProcedure
    .route({ method: "GET", path: "/audit-log", summary: "Audit log, newest first", tags: ["Audit"] })
    .input(
      FilterSchema.extend({
        limit: z.coerce.number().int().min(1).max(200).default(50),
        cursor: z.string().max(100).optional(),
      }).optional(),
    )
    .output(z.object({ items: z.array(AuditEntrySchema), nextCursor: z.string().nullable() }))
    .handler(({ context, input }) => {
      const { limit = 50, cursor, ...filter } = input ?? {};
      return page(context.db, context.principal.organizationId, filter, limit, cursor);
    }),

  export: adminProcedure
    .route({ method: "GET", path: "/audit-log/export", summary: "Audit log as CSV", tags: ["Audit"] })
    .input(FilterSchema.optional())
    .output(z.object({ csv: z.string(), rows: z.number(), truncated: z.boolean() }))
    .handler(async ({ context, input }) => {
      const filter = input ?? {};
      const lines = [
        [
          "time",
          "actor_type",
          "actor",
          "actor_id",
          "action",
          "target_type",
          "target",
          "target_id",
          "ip",
          "user_agent",
          "metadata",
        ]
          .map(csvCell)
          .join(","),
      ];
      let cursor: string | undefined;
      let count = 0;
      let truncated = false;
      do {
        const batch = await page(context.db, context.principal.organizationId, filter, 1000, cursor);
        for (const r of batch.items) {
          lines.push(
            [
              r.createdAt.toISOString(),
              r.actorType,
              r.actorLabel,
              r.actorId,
              r.action,
              r.targetType,
              r.targetLabel,
              r.targetId,
              r.ip,
              r.userAgent,
              r.metadata,
            ]
              .map(csvCell)
              .join(","),
          );
        }
        count += batch.items.length;
        cursor = batch.nextCursor ?? undefined;
        if (cursor && count >= CSV_LIMIT) {
          truncated = true;
          break;
        }
      } while (cursor);
      await appendAudit(
        context.db,
        context.principal,
        { action: "audit.export", metadata: { rows: count, truncated, filter } },
        context.meta,
      );
      return { csv: `${lines.join("\r\n")}\r\n`, rows: count, truncated };
    }),
};
