import { index, jsonb, pgEnum, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { createdAt, id } from "./types.ts";

export const AI_PROPOSAL_KINDS = ["page.create", "page.edit"] as const;
export type AiProposalKind = (typeof AI_PROPOSAL_KINDS)[number];

export const aiProposalStatus = pgEnum("ai_proposal_status", [
  "pending",
  "approved",
  "rejected",
  "applied",
  "failed",
]);
export type AiProposalStatus = (typeof aiProposalStatus.enumValues)[number];

/** The AI client that proposed it: an OAuth client (MCP) or an API key. */
export type AiProposalSourceType = "oauth" | "api_key" | "other";

/**
 * A change an AI client (MCP, API) wants to make, waiting for a person's approval in the Inbox. Applied with
 * the approver's principal.
 */
export const aiProposal = pgTable(
  "ai_proposal",
  {
    id: id(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** The person who must approve. */
    assigneeId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** One of AI_PROPOSAL_KINDS; text so new kinds need no migration. */
    kind: text().notNull(),
    title: text().notNull(),
    summary: text().notNull().default(""),
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    preview: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    status: aiProposalStatus().notNull().default("pending"),
    sourceType: text().$type<AiProposalSourceType>().notNull().default("other"),
    sourceId: text(),
    sourceLabel: text(),
    result: jsonb().$type<Record<string, unknown>>(),
    error: text(),
    decidedBy: text().references(() => user.id, { onDelete: "set null" }),
    decidedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("ai_proposal_org_assignee_status_idx").on(t.organizationId, t.assigneeId, t.status, t.createdAt),
  ],
);
