import { sql } from "drizzle-orm";
import { check, index, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { createdAt, id, updatedAt } from "./types.ts";

export const SPACE_COLORS = ["rose", "coral", "amber", "moss", "teal", "sky", "iris", "plum"] as const;
export type SpaceColor = (typeof SPACE_COLORS)[number];

export const spaceColor = pgEnum("space_color", SPACE_COLORS);

/** What a person may do in a space, lowest first. */
export const ACCESS_LEVELS = ["read", "comment", "edit", "manage"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];
export const accessLevel = pgEnum("access_level", ACCESS_LEVELS);

/** Access every workspace member has to a standard space; `manage` only comes from grants. */
export const DEFAULT_ACCESS = ["none", "read", "comment", "edit"] as const;
export type DefaultAccess = (typeof DEFAULT_ACCESS)[number];
export const defaultAccess = pgEnum("default_access", DEFAULT_ACCESS);

/**
 * What AI clients (API keys, OAuth) may do in a space; it only narrows the workspace switches.
 * `inherit`: the workspace settings. `read`: read only. `propose`: writes always become proposals.
 * `off`: the space does not exist for them.
 */
export const SPACE_AI_ACCESS = ["inherit", "read", "propose", "off"] as const;
export type SpaceAiAccess = (typeof SPACE_AI_ACCESS)[number];
export const spaceAiAccess = pgEnum("space_ai_access", SPACE_AI_ACCESS);

/** Who a grant or page restriction names: one person or a group. */
export const SUBJECT_TYPES = ["user", "group"] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];
export const subjectType = pgEnum("subject_type", SUBJECT_TYPES);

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
    kind: spaceKind().notNull().default("standard"),
    defaultAccess: defaultAccess().notNull().default("edit"),
    aiAccess: spaceAiAccess().notNull().default("inherit"),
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

/**
 * Access to a space for one person or one group (`subjectId` is a user or `user_group` id). The effective
 * level is the highest of the space default and every grant that applies, capped by the workspace role.
 */
export const spaceGrant = pgTable(
  "space_grant",
  {
    spaceId: text()
      .notNull()
      .references(() => space.id, { onDelete: "cascade" }),
    subjectType: subjectType().notNull(),
    subjectId: text().notNull(),
    level: accessLevel().notNull(),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.spaceId, t.subjectType, t.subjectId] }),
    index("space_grant_subject_idx").on(t.subjectType, t.subjectId),
  ],
);
