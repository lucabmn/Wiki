import { sql } from "drizzle-orm";
import { check, index, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { createdAt, id, updatedAt } from "./types.ts";

export const SPACE_COLORS = ["rose", "coral", "amber", "moss", "teal", "sky", "iris", "plum"] as const;
export type SpaceColor = (typeof SPACE_COLORS)[number];

export const spaceColor = pgEnum("space_color", SPACE_COLORS);
export const spaceVisibility = pgEnum("space_visibility", ["workspace", "private"]);
export const spaceRole = pgEnum("space_role", ["viewer", "editor", "manager"]);
/** `personal`: one per member and workspace, readable by its owner only (private notes and AI memory). */
export const spaceKind = pgEnum("space_kind", ["standard", "personal"]);
export type SpaceKind = (typeof spaceKind.enumValues)[number];

export const space = pgTable(
  "space",
  {
    id: id(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text().notNull(),
    slug: text().notNull(),
    description: text(),
    icon: text().notNull().default("BookOpen"),
    color: spaceColor().notNull().default("sky"),
    visibility: spaceVisibility().notNull().default("workspace"),
    kind: spaceKind().notNull().default("standard"),
    /**
     * Owner of a personal space. Deleting the account deletes the space with its pages; leaving the
     * workspace keeps it, unreadable by anyone, until the person returns or the account is deleted.
     */
    ownerId: text().references(() => user.id, { onDelete: "cascade" }),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex("space_org_slug_idx").on(t.organizationId, t.slug),
    uniqueIndex("space_personal_owner_idx")
      .on(t.organizationId, t.ownerId)
      .where(sql`${t.kind} = 'personal'`),
    check("space_personal_owner_check", sql`${t.kind} = 'standard' or ${t.ownerId} is not null`),
  ],
);

export const spaceMember = pgTable(
  "space_member",
  {
    spaceId: text()
      .notNull()
      .references(() => space.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: spaceRole().notNull().default("viewer"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.spaceId, t.userId] }), index("space_member_user_idx").on(t.userId)],
);
