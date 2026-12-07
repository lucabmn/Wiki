import { sql } from "drizzle-orm";
import { index, pgTable, primaryKey, text, uniqueIndex } from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { createdAt, id, updatedAt } from "./types.ts";

/**
 * People grouped for space grants and page restrictions. `source` is "octavo" for groups managed here;
 * a directory sync (e.g. Entra ID) will set its own source and `externalId`.
 */
export const userGroup = pgTable(
  "user_group",
  {
    id: id(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text().notNull(),
    description: text().notNull().default(""),
    source: text().notNull().default("octavo"),
    externalId: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("user_group_org_name_idx").on(t.organizationId, sql`lower(${t.name})`),
    uniqueIndex("user_group_external_idx")
      .on(t.organizationId, t.source, t.externalId)
      .where(sql`${t.externalId} is not null`),
  ],
);

export const userGroupMember = pgTable(
  "user_group_member",
  {
    groupId: text()
      .notNull()
      .references(() => userGroup.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.userId] }), index("user_group_member_user_idx").on(t.userId)],
);
