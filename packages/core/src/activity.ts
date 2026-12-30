import type { Database } from "@octavo/db";
import { auditLog, page, type SpaceColor, space, user } from "@octavo/db/schema";
import { and, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { accessibleSpaceIds, pageVisibleCondition } from "./access.ts";
import type { Principal } from "./principal.ts";

export const ACTIVITY_TYPES = ["created", "updated", "published", "commented", "trashed"] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

const ACTION_TYPE: Record<string, ActivityType> = {
  "page.create": "created",
  "page.duplicate": "created",
  "page.publish": "published",
  "page.trash": "trashed",
  "comment.create": "commented",
};

export type ActivityEvent = {
  id: string;
  type: ActivityType;
  at: Date;
  actor: { id: string | null; name: string; image: string | null };
  /** `private`: in the caller's own private space (nobody else sees these events). */
  page: { id: string; title: string; trashed: boolean; private: boolean };
  space: { id: string; name: string; slug: string; icon: string; color: SpaceColor };
};

/** An edit counts as an "update" only when it happened clearly after the page was created. */
const EDIT_GRACE = sql`interval '1 minute'`;

/**
 * Recent page events in spaces the caller can read, newest first. AI memory entries are left out.
 * Created/published/trashed/commented come from the audit log; "updated" is each page's latest edit.
 */
export async function listActivity(
  db: Database,
  principal: Principal,
  options: { limit?: number; before?: Date } = {},
): Promise<ActivityEvent[]> {
  const limit = Math.min(Math.max(options.limit ?? 40, 1), 100);
  const spaceIds = await accessibleSpaceIds(db, principal);
  if (!spaceIds.length) return [];

  const pageColumns = {
    pageId: page.id,
    pageTitle: page.title,
    deletedAt: page.deletedAt,
    spaceKind: space.kind,
    spaceId: space.id,
    spaceName: space.name,
    spaceSlug: space.slug,
    spaceIcon: space.icon,
    spaceColor: space.color,
  };

  const logged = await db
    .select({
      id: auditLog.id,
      action: auditLog.action,
      at: auditLog.createdAt,
      actorId: auditLog.actorId,
      actorLabel: auditLog.actorLabel,
      actorImage: user.image,
      ...pageColumns,
    })
    .from(auditLog)
    .innerJoin(page, eq(page.id, auditLog.targetId))
    .innerJoin(space, eq(space.id, page.spaceId))
    .leftJoin(user, eq(user.id, auditLog.actorId))
    .where(
      and(
        eq(auditLog.organizationId, principal.organizationId),
        eq(auditLog.targetType, "page"),
        inArray(auditLog.action, Object.keys(ACTION_TYPE)),
        inArray(page.spaceId, spaceIds),
        pageVisibleCondition(principal),
        eq(page.isMemory, false),
        options.before ? lt(auditLog.createdAt, options.before) : undefined,
      ),
    )
    .orderBy(desc(auditLog.createdAt))
    .limit(limit);

  const edited = await db
    .select({
      at: page.updatedAt,
      actorId: page.updatedBy,
      actorName: user.name,
      actorImage: user.image,
      ...pageColumns,
    })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .leftJoin(user, eq(user.id, page.updatedBy))
    .where(
      and(
        eq(page.organizationId, principal.organizationId),
        inArray(page.spaceId, spaceIds),
        pageVisibleCondition(principal),
        eq(page.isMemory, false),
        gt(page.updatedAt, sql`${page.createdAt} + ${EDIT_GRACE}`),
        options.before ? lt(page.updatedAt, options.before) : undefined,
      ),
    )
    .orderBy(desc(page.updatedAt))
    .limit(limit);

  const shape = (r: (typeof logged)[number] | (typeof edited)[number]) => ({
    page: {
      id: r.pageId,
      title: r.pageTitle,
      trashed: r.deletedAt !== null,
      private: r.spaceKind === "personal",
    },
    space: {
      id: r.spaceId,
      name: r.spaceName,
      slug: r.spaceSlug,
      icon: r.spaceIcon,
      color: r.spaceColor,
    },
  });

  const events: ActivityEvent[] = [
    ...logged.map((r) => ({
      id: r.id,
      type: ACTION_TYPE[r.action] ?? "updated",
      at: r.at,
      actor: { id: r.actorId, name: r.actorLabel, image: r.actorImage },
      ...shape(r),
    })),
    ...edited.map((r) => ({
      id: `edit-${r.pageId}-${r.at.getTime()}`,
      type: "updated" as const,
      at: r.at,
      actor: { id: r.actorId, name: r.actorName ?? "Someone", image: r.actorImage },
      ...shape(r),
    })),
  ];
  return events.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit);
}
