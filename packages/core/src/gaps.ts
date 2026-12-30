import type { Database } from "@octavo/db";
import { type GapStatus, knowledgeGap } from "@octavo/db/schema";
import { and, count, desc, eq, lt, sql } from "drizzle-orm";
import { assert, canManageWorkspace } from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { MAX_GAP_QUESTION } from "./company-ai-options.ts";
import { invalid, notFound } from "./errors.ts";
import { loadPage } from "./pages.ts";
import type { Principal } from "./principal.ts";
import { fold, queryTerms } from "./search/terms.ts";
import { redactSecrets } from "./secrets.ts";

/*
 * Knowledge gaps: questions the wiki did not answer, reported by AI clients (`report_gap`) or by people from
 * the search. Admins see the question and how often it came up, never who asked.
 */

/** Open gaps kept per workspace; more would be noise, not a list to work through. */
export const MAX_OPEN_GAPS = 500;
/** Questions nobody asked again for this long are deleted. */
export const GAP_RETENTION_DAYS = 365;
/** Share of common words from which two questions count as the same. */
const SAME_QUESTION = 0.75;

export const gapKey = (question: string) =>
  [...new Set(queryTerms(question).map(fold))].sort().join(" ").slice(0, 300);

function overlap(a: string, b: string): number {
  const left = new Set(a.split(" "));
  const right = new Set(b.split(" "));
  let common = 0;
  for (const word of left) if (right.has(word)) common++;
  return common / (left.size + right.size - common);
}

export type Gap = {
  id: string;
  question: string;
  count: number;
  status: GapStatus;
  pageId: string | null;
  pageTitle: string | null;
  lastAskedAt: Date;
  createdAt: Date;
};

export type ReportOutcome = "added" | "counted" | "full";

/**
 * Notes a question the shared wiki does not answer. The same question counts up; a resolved one that comes up
 * again is opened again, a dismissed one stays dismissed.
 */
export async function reportGap(
  db: Database,
  principal: Principal,
  input: { question: string },
): Promise<{ outcome: ReportOutcome }> {
  const question = redactSecrets(input.question).text.replace(/\s+/g, " ").trim().slice(0, MAX_GAP_QUESTION);
  const key = gapKey(question);
  if (!key) throw invalid("gap.question_missing", "Say what is missing in the wiki.");
  const known = await db
    .select({ id: knowledgeGap.id, key: knowledgeGap.key, status: knowledgeGap.status })
    .from(knowledgeGap)
    .where(eq(knowledgeGap.organizationId, principal.organizationId))
    .orderBy(desc(knowledgeGap.lastAskedAt))
    .limit(2 * MAX_OPEN_GAPS);
  const same =
    known.find((g) => g.key === key) ??
    known
      .map((g) => ({ ...g, score: overlap(g.key, key) }))
      .filter((g) => g.score >= SAME_QUESTION)
      .sort((a, b) => b.score - a.score)[0];
  if (!same && known.filter((g) => g.status === "open").length >= MAX_OPEN_GAPS) return { outcome: "full" };
  const now = new Date();
  const countUp = { count: sql`${knowledgeGap.count} + 1`, lastAskedAt: now };
  if (same) {
    await db
      .update(knowledgeGap)
      .set({
        ...countUp,
        ...(same.status === "resolved"
          ? { status: "open" as const, pageId: null, decidedBy: null, decidedAt: null }
          : {}),
      })
      .where(eq(knowledgeGap.id, same.id));
    return { outcome: "counted" };
  }
  await db
    .insert(knowledgeGap)
    .values({ organizationId: principal.organizationId, question, key, lastAskedAt: now })
    // Two clients reporting the same question at once.
    .onConflictDoUpdate({ target: [knowledgeGap.organizationId, knowledgeGap.key], set: countUp });
  return { outcome: "added" };
}

const assertAdmin = (principal: Principal) =>
  assert(canManageWorkspace(principal), "access.admin_only", "Only workspace admins can see knowledge gaps.");

export async function listGaps(
  db: Database,
  principal: Principal,
  input: { status?: GapStatus; limit?: number } = {},
): Promise<Gap[]> {
  assertAdmin(principal);
  const rows = await db
    .select({
      id: knowledgeGap.id,
      question: knowledgeGap.question,
      count: knowledgeGap.count,
      status: knowledgeGap.status,
      pageId: knowledgeGap.pageId,
      lastAskedAt: knowledgeGap.lastAskedAt,
      createdAt: knowledgeGap.createdAt,
    })
    .from(knowledgeGap)
    .where(
      and(
        eq(knowledgeGap.organizationId, principal.organizationId),
        eq(knowledgeGap.status, input.status ?? "open"),
      ),
    )
    .orderBy(desc(knowledgeGap.count), desc(knowledgeGap.lastAskedAt), knowledgeGap.id)
    .limit(Math.min(input.limit ?? 100, MAX_OPEN_GAPS));
  // Admins have no implicit access to every space: a page they cannot open stays unnamed.
  return Promise.all(
    rows.map(async (row) => {
      const answer = row.pageId ? await loadPage(db, principal, row.pageId).catch(() => null) : null;
      return { ...row, pageId: answer?.page.id ?? null, pageTitle: answer?.page.title ?? null };
    }),
  );
}

/** Closes a gap (`resolved`, optionally with the page that answers it now; `dismissed`) or opens it again. */
export async function decideGap(
  db: Database,
  principal: Principal,
  id: string,
  input: { status: GapStatus; pageId?: string | null },
  meta?: RequestMeta,
): Promise<void> {
  assertAdmin(principal);
  if (input.pageId) await loadPage(db, principal, input.pageId);
  const closed = input.status !== "open";
  const rows = await db
    .update(knowledgeGap)
    .set({
      status: input.status,
      pageId: input.status === "resolved" ? (input.pageId ?? null) : null,
      decidedBy: closed ? principal.userId : null,
      decidedAt: closed ? new Date() : null,
    })
    .where(and(eq(knowledgeGap.id, id), eq(knowledgeGap.organizationId, principal.organizationId)))
    .returning({ id: knowledgeGap.id });
  if (!rows.length) throw notFound("gap");
  await appendAudit(
    db,
    principal,
    { action: "gap.decide", target: { type: "knowledge_gap", id }, metadata: { status: input.status } },
    meta,
  );
}

export async function countOpenGaps(db: Database, principal: Principal): Promise<number> {
  assertAdmin(principal);
  const [row] = await db
    .select({ n: count() })
    .from(knowledgeGap)
    .where(and(eq(knowledgeGap.organizationId, principal.organizationId), eq(knowledgeGap.status, "open")));
  return row?.n ?? 0;
}

export async function pruneGaps(db: Database, now: Date = new Date()): Promise<number> {
  const before = new Date(now.getTime() - GAP_RETENTION_DAYS * 86_400_000);
  const rows = await db
    .delete(knowledgeGap)
    .where(lt(knowledgeGap.lastAskedAt, before))
    .returning({ id: knowledgeGap.id });
  return rows.length;
}
