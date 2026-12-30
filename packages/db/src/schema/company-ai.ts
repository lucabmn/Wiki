import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { page } from "./pages.ts";
import { createdAt, id, updatedAt } from "./types.ts";

/** A company word and what it means, e.g. `{ term: "RMA", meaning: "Return of a defective robot" }`. */
export type GlossaryEntry = { term: string; meaning: string };

/** What every connected AI learns about the company before it answers. One row per workspace. */
export const companyProfile = pgTable("company_profile", {
  organizationId: text()
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  /** Who the company is: business, customers, places. */
  about: text().notNull().default(""),
  /** How AI should answer and what it must not do. */
  rules: text().notNull().default(""),
  glossary: jsonb().$type<GlossaryEntry[]>().notNull().default([]),
  updatedBy: text().references(() => user.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * A wiki page that AI clients use as a skill (Agent Skills, MCP extension SEP-2640): the page is the
 * instructions, this row its name and when to use it. Access is the page's own.
 */
export const pageSkill = pgTable(
  "page_skill",
  {
    pageId: text()
      .primaryKey()
      .references(() => page.id, { onDelete: "cascade" }),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** Agent Skills name: lower-case letters, digits and single hyphens, at most 64 characters. */
    name: text().notNull(),
    /** When to use it; what the AI decides by. */
    description: text().notNull(),
    enabled: boolean().notNull().default(true),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("page_skill_org_name_idx").on(t.organizationId, t.name)],
);

/** Someone vouches for a page's content until a date; AI clients see it and prefer checked pages. */
export const pageReview = pgTable(
  "page_review",
  {
    pageId: text()
      .primaryKey()
      .references(() => page.id, { onDelete: "cascade" }),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** Who keeps the page right and gets the reminder. */
    ownerId: text().references(() => user.id, { onDelete: "set null" }),
    verifiedAt: timestamp({ withTimezone: true }).notNull(),
    verifiedBy: text().references(() => user.id, { onDelete: "set null" }),
    /** `page.version` that was checked; a later version means the page changed since. */
    verifiedVersion: integer().notNull(),
    /** Check again after this many months; null: no date. */
    intervalMonths: integer(),
    dueAt: timestamp({ withTimezone: true }),
    /** When the owner was reminded of the current `dueAt`. */
    remindedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("page_review_org_due_idx").on(t.organizationId, t.dueAt)],
);

export const GAP_STATUSES = ["open", "resolved", "dismissed"] as const;
export type GapStatus = (typeof GAP_STATUSES)[number];
export const gapStatus = pgEnum("knowledge_gap_status", GAP_STATUSES);

/**
 * A question the wiki could not answer, reported by an AI client or a person. Never who asked: admins see
 * what is missing, not who was looking for it.
 */
export const knowledgeGap = pgTable(
  "knowledge_gap",
  {
    id: id(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    question: text().notNull(),
    /** The question's words, folded and sorted: the same question counts up instead of repeating. */
    key: text().notNull(),
    count: integer().notNull().default(1),
    status: gapStatus().notNull().default("open"),
    /** The page that answers it now. */
    pageId: text().references(() => page.id, { onDelete: "set null" }),
    decidedBy: text().references(() => user.id, { onDelete: "set null" }),
    decidedAt: timestamp({ withTimezone: true }),
    lastAskedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("knowledge_gap_org_key_idx").on(t.organizationId, t.key),
    index("knowledge_gap_org_status_idx").on(t.organizationId, t.status, t.lastAskedAt),
  ],
);
