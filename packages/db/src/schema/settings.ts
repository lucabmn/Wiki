import { boolean, integer, pgEnum, pgTable, primaryKey, text } from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { createdAt, updatedAt } from "./types.ts";

/** What AI memory is for people who have not decided themselves: off until they opt in, or on. */
export const AI_MEMORY_DEFAULTS = ["ask", "on"] as const;
export type AiMemoryDefault = (typeof AI_MEMORY_DEFAULTS)[number];
export const aiMemoryDefault = pgEnum("ai_memory_default", AI_MEMORY_DEFAULTS);

export const workspaceSettings = pgTable("workspace_settings", {
  organizationId: text()
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  aiAccessEnabled: boolean().notNull().default(true),
  aiWriteEnabled: boolean().notNull().default(false),
  /** AI changes to the shared wiki become proposals that the person approves in the Inbox. */
  aiWriteReview: boolean().notNull().default(true),
  /** AI clients with the `notes` scope may write memory into each person's private space. */
  aiMemoryEnabled: boolean().notNull().default(true),
  /** Personal AI memory for people who have not chosen: `ask` (off until they opt in) or `on`. */
  aiMemoryDefault: aiMemoryDefault().notNull().default("ask"),
  /** Memory entries neither changed nor read by AI for this many months are deleted; null: no limit. */
  memoryRetentionMaxMonths: integer(),
  /** Editors may share single pages by a read-only link that needs no account. */
  publicLinksEnabled: boolean().notNull().default(false),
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
    /** The person's own AI memory choice; null until they decide (the workspace default applies). */
    aiMemoryEnabled: boolean(),
    /** Delete memory entries neither changed nor read by AI for this many months; null: never. */
    memoryRetentionMonths: integer(),
    /** Inbox notices when an AI client stores or changes memory. */
    memoryNotices: boolean().notNull().default(true),
    /** E-mail for mentions, tasks, comments and pages to confirm. */
    emailNotices: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId] })],
);

/**
 * Limits of one OAuth connection (a person's consent for a client in a workspace). `spaceIds`: the shared
 * spaces the client may use; null means every space the person can read. No row means no limits.
 */
export const oauthConnectionSettings = pgTable(
  "oauth_connection_settings",
  {
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    clientId: text().notNull(),
    spaceIds: text().array(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId, t.clientId] })],
);
