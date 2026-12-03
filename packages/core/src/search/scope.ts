import type { Database } from "@octavo/db";
import { space, spaceMember } from "@octavo/db/schema";
import { and, eq } from "drizzle-orm";
import { canEditPages, effectiveSpaceRole, readableSpaceCondition } from "../access.ts";
import { hasScope, type Principal } from "../principal.ts";

/**
 * Which part of the caller's knowledge a search covers: everything they can read, the shared wiki only,
 * their private space (notes and memory), or their AI memory only.
 */
export const SEARCH_AREAS = ["all", "wiki", "private", "memory"] as const;
export type SearchArea = (typeof SEARCH_AREAS)[number];

/**
 * What a search may return: pages in `readable` spaces, drafts only in `drafts` spaces (where the caller
 * edits), and with `memoryOnly` only AI memory entries.
 */
export type SearchScope = { readable: string[]; drafts: string[]; memoryOnly: boolean };

/** One query: the readable spaces of the requested area with the caller's role in each. */
export async function searchScope(
  db: Database,
  principal: Principal,
  area: SearchArea = "all",
): Promise<SearchScope> {
  const empty = { readable: [], drafts: [], memoryOnly: area === "memory" };
  if (area === "wiki" && !hasScope(principal, "wiki:read")) return empty;
  if ((area === "private" || area === "memory") && !hasScope(principal, "notes")) return empty;
  const rows = await db
    .select({
      id: space.id,
      organizationId: space.organizationId,
      visibility: space.visibility,
      kind: space.kind,
      ownerId: space.ownerId,
      membership: spaceMember.role,
    })
    .from(space)
    .leftJoin(spaceMember, and(eq(spaceMember.spaceId, space.id), eq(spaceMember.userId, principal.userId)))
    .where(
      and(
        readableSpaceCondition(principal),
        area === "wiki"
          ? eq(space.kind, "standard")
          : area === "all"
            ? undefined
            : eq(space.kind, "personal"),
      ),
    );
  const visible = rows
    .map((r) => ({ ...r, role: effectiveSpaceRole(principal, r, r.membership ?? null) }))
    .filter((r) => r.role !== null);
  return {
    readable: visible.map((r) => r.id),
    drafts: visible.filter((r) => canEditPages(r.role, principal, r.kind)).map((r) => r.id),
    memoryOnly: area === "memory",
  };
}
