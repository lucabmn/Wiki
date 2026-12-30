import { ACTIVITY_TYPES, listActivity } from "@octavo/core/activity";
import { avatarState } from "@octavo/core/avatars";
import { getNotificationSettings, setNotificationSettings } from "@octavo/core/notice-mail";
import { listFavorites, recentPages } from "@octavo/core/pages";
import { AVATAR_SOURCES, user } from "@octavo/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { authedProcedure, sessionProcedure } from "../procedures.ts";
import { PageListItemSchema, SpaceColorSchema, WorkspaceRoleSchema } from "../schemas.ts";

const ActivityEventSchema = z.object({
  id: z.string(),
  type: z.enum(ACTIVITY_TYPES),
  at: z.date(),
  actor: z.object({ id: z.string().nullable(), name: z.string(), image: z.string().nullable() }),
  page: z.object({ id: z.string(), title: z.string(), trashed: z.boolean(), private: z.boolean() }),
  space: z.object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    icon: z.string(),
    color: SpaceColorSchema,
  }),
});

const NotificationSettingsSchema = z.object({
  /** Mails about mentions, tasks, comments and read requests. */
  emailNotices: z.boolean(),
});

export const meRouter = {
  get: authedProcedure
    .route({ method: "GET", path: "/me", summary: "The signed-in user", tags: ["Me"] })
    .output(
      z.object({
        id: z.string(),
        name: z.string(),
        email: z.string(),
        image: z.string().nullable(),
        organizationId: z.string(),
        role: WorkspaceRoleSchema,
        via: z.enum(["session", "api_key", "oauth"]),
      }),
    )
    .handler(async ({ context: { db, principal } }) => {
      const [row] = await db.select().from(user).where(eq(user.id, principal.userId)).limit(1);
      return {
        id: principal.userId,
        name: row?.name ?? "",
        email: row?.email ?? "",
        image: row?.image ?? null,
        organizationId: principal.organizationId,
        role: principal.role,
        via: principal.via,
      };
    }),

  avatar: sessionProcedure
    .route({
      method: "GET",
      path: "/me/avatar",
      summary: "Where your picture comes from",
      description:
        "`source`: uploaded in Octavo, taken from Microsoft 365, or null without a picture. Upload and remove " +
        "with `POST` and `DELETE /api/avatars`.",
      tags: ["Me"],
    })
    .output(z.object({ source: z.enum(AVATAR_SOURCES).nullable(), microsoftLinked: z.boolean() }))
    .handler(({ context }) => avatarState(context.db, context.principal.userId)),

  notifications: sessionProcedure
    .route({ method: "GET", path: "/me/notifications", summary: "Your notification settings", tags: ["Me"] })
    .output(NotificationSettingsSchema)
    .handler(({ context }) => getNotificationSettings(context.db, context.principal)),

  setNotifications: sessionProcedure
    .route({
      method: "PATCH",
      path: "/me/notifications",
      summary: "Change your notification settings",
      tags: ["Me"],
    })
    .input(NotificationSettingsSchema)
    .output(NotificationSettingsSchema)
    .handler(({ context, input }) => setNotificationSettings(context.db, context.principal, input)),

  recent: authedProcedure
    .route({ method: "GET", path: "/me/recent", summary: "Pages you opened recently", tags: ["Me"] })
    .input(z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) }).optional())
    .output(z.array(PageListItemSchema.extend({ viewedAt: z.date() })))
    .handler(({ context, input }) => recentPages(context.db, context.principal, input?.limit)),

  favorites: authedProcedure
    .route({ method: "GET", path: "/me/favorites", summary: "Your favourite pages", tags: ["Me"] })
    .output(z.array(PageListItemSchema))
    .handler(({ context }) => listFavorites(context.db, context.principal)),

  activity: authedProcedure
    .route({
      method: "GET",
      path: "/activity",
      summary: "Recent page events in spaces you can read",
      tags: ["Me"],
    })
    .input(
      z
        .object({
          limit: z.coerce.number().int().min(1).max(100).default(40),
          before: z.coerce.date().optional(),
        })
        .optional(),
    )
    .output(z.array(ActivityEventSchema))
    .handler(({ context, input }) =>
      listActivity(context.db, context.principal, {
        limit: input?.limit,
        ...(input?.before ? { before: input.before } : {}),
      }),
    ),
};
