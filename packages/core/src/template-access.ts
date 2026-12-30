import { pageTemplate } from "@octavo/db/schema";
import { and, eq, isNotNull, isNull, or, type SQL, sql } from "drizzle-orm";
import { readableSpaceCondition } from "./access.ts";
import { hasScope, type Principal } from "./principal.ts";

/*
 * Who may see a template: everyone in the workspace, or the readers of its space. Its own module because
 * file access needs it too: files of a template belong to no page, their storage key names the template.
 */

export const templateFilePrefix = (templateId: string) => `templates/${templateId}/`;

/** The template a stored file belongs to, or null for files of pages and loose files. */
export const templateOfKey = (storageKey: string): string | null =>
  /^templates\/([A-Za-z0-9_-]+)\//.exec(storageKey)?.[1] ?? null;

/** Over `page_template` left-joined with `space`. Credentials limited to spaces see only templates of those. */
export function readableTemplateCondition(principal: Principal): SQL {
  const everywhere = hasScope(principal, "wiki:read") && (principal.via === "session" || !principal.spaceIds);
  return and(
    eq(pageTemplate.organizationId, principal.organizationId),
    or(
      everywhere ? isNull(pageTemplate.spaceId) : sql`false`,
      and(isNotNull(pageTemplate.spaceId), readableSpaceCondition(principal)),
    ),
  ) as SQL;
}
