import { sql } from "drizzle-orm";
import { check, integer, pgTable, text } from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { createdAt, id } from "./types.ts";

/** Where a picture came from: uploaded in Octavo, or read from the person's Microsoft 365 profile. */
export const AVATAR_SOURCES = ["upload", "microsoft"] as const;
export type AvatarSource = (typeof AVATAR_SOURCES)[number];

/**
 * The picture of one person or one workspace (exactly one owner per row, at most one row per owner).
 * `user.image` and `organization.logo` hold its URL; a replaced picture gets a new row and so a new URL.
 */
export const avatar = pgTable(
  "avatar",
  {
    id: id(),
    userId: text()
      .unique()
      .references(() => user.id, { onDelete: "cascade" }),
    organizationId: text()
      .unique()
      .references(() => organization.id, { onDelete: "cascade" }),
    source: text().$type<AvatarSource>().notNull().default("upload"),
    storageKey: text().notNull().unique(),
    mimeType: text().notNull(),
    size: integer().notNull(),
    sha256: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [check("avatar_one_owner", sql`num_nonnulls(${t.userId}, ${t.organizationId}) = 1`)],
);
