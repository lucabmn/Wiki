import { boolean, pgTable, primaryKey, text } from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { createdAt, updatedAt } from "./types.ts";

export const workspaceSettings = pgTable("workspace_settings", {
  organizationId: text()
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  aiAccessEnabled: boolean().notNull().default(true),
  aiWriteEnabled: boolean().notNull().default(false),
  /** AI clients with the `notes` scope may write memory into each person's private space. */
  aiMemoryEnabled: boolean().notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Per person and workspace. No row means the defaults. */
export const memberSettings = pgTable(
  "member_settings",
  {
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    aiMemoryEnabled: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId] })],
);
