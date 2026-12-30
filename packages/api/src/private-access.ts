import { appendAudit } from "@octavo/core/audit";
import { DomainError } from "@octavo/core/errors";
import type { Principal } from "@octavo/core/principal";
import type { Database } from "@octavo/db";
import { comment, page, space } from "@octavo/db/schema";
import { os } from "@orpc/server";
import { and, eq, sql } from "drizzle-orm";
import type { ApiContext } from "./context.ts";

/*
 * REST calls of API keys and OAuth clients that read or write the caller's private notes or memory get one
 * audit row each, like MCP tool calls: the action, the client, counts and `private: true`, never ids, titles
 * or words. That row is what the person's own AI access log lists; admins see that a call happened, not what
 * it touched. Calls in the browser (sessions) are the person themselves and are not logged here.
 */

export type PrivateAccessAction =
  | "ai.fetch"
  | "ai.recall"
  | "ai.remember"
  | "ai.forget"
  | "ai.list_pages"
  | "ai.page_create"
  | "ai.page_update"
  | "ai.recent_changes"
  | "ai.list_tasks"
  | "ai.complete_task";

/** What a call touches: the private space itself, or a page, comment or space that may be the caller's. */
type Target = { always?: boolean; page?: unknown; comment?: unknown; space?: unknown };

type Input = Record<string, unknown>;

export type PrivateAccessSpec = {
  action: PrivateAccessAction;
  target?: (input: Input) => Target;
  /** For listings that mix shared and private pages: how many private ones the output holds. */
  privateCount?: (output: unknown) => number;
  /** Counts and flags only. */
  metadata?: (input: Input, output: unknown) => Record<string, unknown>;
};

const text = (value: unknown) => (typeof value === "string" && value ? value : null);

/** Whether the page, comment or space is in the caller's own private space. */
async function inOwnPrivateSpace(db: Database, principal: Principal, target: Target): Promise<boolean> {
  const own = and(
    eq(space.organizationId, principal.organizationId),
    eq(space.kind, "personal"),
    eq(space.ownerId, principal.userId),
  );
  const pageId = text(target.page);
  const commentId = text(target.comment);
  const spaceId = text(target.space);
  if (pageId || commentId) {
    const [row] = await db
      .select({ one: sql<number>`1` })
      .from(page)
      .innerJoin(space, eq(space.id, page.spaceId))
      .where(
        and(
          pageId
            ? eq(page.id, pageId)
            : sql`${page.id} = (select c.page_id from ${comment} c where c.id = ${commentId})`,
          own,
        ),
      )
      .limit(1);
    return Boolean(row);
  }
  if (spaceId) {
    const [row] = await db
      .select({ one: sql<number>`1` })
      .from(space)
      .where(and(eq(space.id, spaceId), own))
      .limit(1);
    return Boolean(row);
  }
  return false;
}

/** Private pages in a listing of pages that carry `isPrivate`. */
export const countPrivate = (output: unknown) =>
  Array.isArray(output) ? output.filter((p) => (p as { isPrivate?: unknown }).isPrivate === true).length : 0;

/** Middleware for one REST procedure: records the call in the person's AI access log when it was private. */
export function privateAccess(spec: PrivateAccessSpec) {
  return os
    .$context<ApiContext & { principal: Principal }>()
    .middleware(async ({ context, next }, rawInput) => {
      const { principal } = context;
      if (principal.via === "session") return next();
      const input = (rawInput ?? {}) as Input;
      const target = spec.target?.(input) ?? {};
      // Looked up before the call: a trash or delete may remove what it points to.
      const touches = target.always === true || (await inOwnPrivateSpace(context.db, principal, target));
      if (!touches && !spec.privateCount) return next();
      let outcome = "ok";
      let output: unknown;
      try {
        const result = await next();
        output = result.output;
        return result;
      } catch (error) {
        outcome = error instanceof DomainError ? error.code.toLowerCase() : "error";
        throw error;
      } finally {
        const privateCount = spec.privateCount && output !== undefined ? spec.privateCount(output) : 0;
        if (touches || privateCount > 0) {
          await appendAudit(
            context.db,
            principal,
            {
              action: spec.action,
              metadata: {
                ...(spec.metadata && output !== undefined ? spec.metadata(input, output) : {}),
                ...(spec.privateCount ? { privateCount } : {}),
                ...(principal.client ? { client: principal.client } : {}),
                via: "rest",
                private: true,
                outcome,
              },
            },
            context.meta,
          ).catch((error: unknown) => console.warn("[octavo] access log row skipped", error));
        }
      }
    });
}
