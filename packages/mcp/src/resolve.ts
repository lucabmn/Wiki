import { DomainError } from "@octavo/core/errors";
import { hasScope } from "@octavo/core/principal";
import { ensurePersonalSpace, listSpaces, type SpaceWithRole } from "@octavo/core/spaces";
import type { ToolContext } from "./context.ts";
import { MESSAGES, ToolFailure } from "./guard.ts";

const PAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PAGE_URL = /\/pages\/([A-Za-z0-9_-]{1,64})(?:[/?#]|$)/;

/** What tools accept to mean the caller's own private space. */
export const PRIVATE_SPACE_REF = "private";

/** Accepts a page id or an Octavo page URL (as returned by search) and returns the id. */
export function parsePageRef(ref: string): string {
  const value = ref.trim();
  if (PAGE_ID.test(value)) return value;
  const match = PAGE_URL.exec(value);
  if (match?.[1]) return match[1];
  throw new DomainError(
    "INVALID",
    `"${ref}" is not a page id or an Octavo page URL.`,
    undefined,
    "mcp.page_ref_invalid",
  );
}

export const pageNotFound = (ref: string) =>
  new DomainError(
    "NOT_FOUND",
    `No page "${ref}" exists that you can access. Use search or list_pages to find the right page id.`,
    undefined,
    "mcp.page_not_found",
  );

/** The caller's private space; created on first use. */
export async function privateSpace(ctx: ToolContext): Promise<SpaceWithRole> {
  if (!hasScope(ctx.principal, "notes")) throw new ToolFailure("notes_not_granted", MESSAGES.notesNotGranted);
  return ensurePersonalSpace(ctx.db, ctx.principal);
}

/**
 * Finds a space the caller can see by id, slug or name (case-insensitive); "private" is the caller's own
 * private space. Spaces the caller cannot see are reported exactly like spaces that do not exist.
 */
export async function resolveSpace(ctx: ToolContext, ref: string): Promise<SpaceWithRole> {
  const wanted = ref.trim().toLowerCase();
  if (wanted === PRIVATE_SPACE_REF) return privateSpace(ctx);
  const spaces = await listSpaces(ctx.db, ctx.principal);
  const found =
    spaces.find((s) => s.id === ref.trim()) ??
    spaces.find((s) => s.slug === wanted) ??
    spaces.find((s) => s.name.toLowerCase() === wanted);
  if (!found) {
    throw new DomainError(
      "NOT_FOUND",
      `No space "${ref}" exists that you can access. Use list_spaces to see the spaces you can use.`,
      undefined,
      "mcp.space_not_found",
    );
  }
  return found;
}
