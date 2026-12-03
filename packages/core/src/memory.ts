import type { Database } from "@octavo/db";
import { memberSettings, page, space } from "@octavo/db/schema";
import { and, asc, desc, eq, ilike, isNull, or, type SQL, sql } from "drizzle-orm";
import { assert, assertAiMayWrite } from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { notFound } from "./errors.ts";
import { createPage, editPage, trashPage, type WrittenPage } from "./pages.ts";
import { forgetWorkspacePolicy, type Principal, workspacePolicy } from "./principal.ts";
import { ensurePersonalSpace } from "./spaces.ts";
import { titleKey } from "./wikilinks.ts";

export type MemorySummary = {
  id: string;
  title: string;
  /** First line of the content, for an index the AI can scan. */
  firstLine: string;
  excerpt: string;
  createdAt: Date;
  updatedAt: Date;
  /** The client that created / last changed it, e.g. "Claude"; null when written in the app. */
  createdVia: string | null;
  updatedVia: string | null;
};

/** Inline Markdown reduced to the words a person reads: link text, no emphasis marks or tags. */
const plainInline = (line: string) =>
  line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|__|~~|==|`)/g, "")
    .replace(/(^|\s)[*_](\S[^*_]*)[*_](?=\s|[.,;:!?]|$)/g, "$1$2");

export const firstLineOf = (markdown: string) =>
  (
    markdown
      .split("\n")
      .map((l) =>
        plainInline(
          l.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ x]\]\s+)?|\d+[.)]\s+|>\s*(?:\[![A-Z]+\]\s*)?)/i, ""),
        ).trim(),
      )
      .find(Boolean) ?? ""
  ).slice(0, 160);

const memoryColumns = {
  id: page.id,
  title: page.title,
  contentMarkdown: page.contentMarkdown,
  excerpt: page.excerpt,
  createdAt: page.createdAt,
  updatedAt: page.updatedAt,
  createdVia: page.createdVia,
  updatedVia: page.updatedVia,
};

const toSummary = (row: { contentMarkdown: string } & Omit<MemorySummary, "firstLine">): MemorySummary => ({
  id: row.id,
  title: row.title,
  firstLine: firstLineOf(row.contentMarkdown),
  excerpt: row.excerpt,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  createdVia: row.createdVia,
  updatedVia: row.updatedVia,
});

/** Live memory entries of the caller (their own private space only). */
const myMemories = (principal: Principal): SQL =>
  and(
    eq(page.organizationId, principal.organizationId),
    eq(page.isMemory, true),
    isNull(page.deletedAt),
    eq(space.kind, "personal"),
    eq(space.ownerId, principal.userId),
  ) as SQL;

export type MemorySort = "updated" | "created" | "title";

export type ListMemoriesInput = {
  /** Filters by words in the title or content. */
  q?: string;
  sort?: MemorySort;
  limit?: number;
  /** Rows after this many (simple paging; lists are short). */
  offset?: number;
  /** Only memories last written by this client, e.g. "Claude". */
  via?: string;
};

/** The caller's memories for the memory list and for `recall` without a query. One query. */
export async function listMemories(
  db: Database,
  principal: Principal,
  input: ListMemoriesInput = {},
): Promise<{ items: MemorySummary[]; total: number }> {
  if (!principal.scopes.includes("notes")) throw notFound("Private space");
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const words = (input.q ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 8);
  const like = (w: string) => `%${w.replace(/[\\%_]/g, "\\$&")}%`;
  const where = and(
    myMemories(principal),
    ...words.map((w) => or(ilike(page.title, like(w)), ilike(page.contentMarkdown, like(w)))),
    input.via ? eq(page.updatedVia, input.via) : undefined,
  );
  const order =
    input.sort === "title"
      ? [asc(sql`lower(${page.title})`), desc(page.updatedAt)]
      : input.sort === "created"
        ? [desc(page.createdAt)]
        : [desc(page.updatedAt)];
  const rows = await db
    .select({ ...memoryColumns, total: sql<number>`count(*) over ()`.mapWith(Number) })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(where)
    .orderBy(...order)
    .limit(limit)
    .offset(Math.max(input.offset ?? 0, 0));
  return { items: rows.map(toSummary), total: rows[0]?.total ?? 0 };
}

export type RememberInput = {
  title: string;
  markdown: string;
  /** Update this memory instead of creating one. */
  id?: string;
};

export type RememberResult = {
  page: WrittenPage;
  /** created: new memory; updated: `id` given, content replaced; merged: same title existed, appended. */
  outcome: "created" | "updated" | "merged";
};

/**
 * Stores a memory in the caller's private space. With `id` the memory's content (and title) is replaced.
 * Without it, a live memory with the same title is extended instead of duplicated (the AI did not read
 * it, so appending loses nothing); otherwise a new memory page is created.
 */
export async function remember(
  db: Database,
  principal: Principal,
  input: RememberInput,
  meta?: RequestMeta,
): Promise<RememberResult> {
  await assertAiMayWrite(db, principal, "personal");
  const personal = await ensurePersonalSpace(db, principal);
  const title = input.title.trim();
  let targetId = input.id ?? null;
  if (targetId) {
    const [existing] = await db
      .select({ id: page.id })
      .from(page)
      .innerJoin(space, eq(space.id, page.spaceId))
      .where(and(myMemories(principal), eq(page.id, targetId)))
      .limit(1);
    if (!existing) throw notFound("Memory");
  } else {
    const [sameTitle] = await db
      .select({ id: page.id })
      .from(page)
      .innerJoin(space, eq(space.id, page.spaceId))
      .where(
        and(
          myMemories(principal),
          sql`lower(trim(regexp_replace(${page.title}, '\\s+', ' ', 'g'))) = ${titleKey(title)}`,
        ),
      )
      .orderBy(desc(page.updatedAt))
      .limit(1);
    targetId = sameTitle?.id ?? null;
  }
  if (!targetId) {
    const created = await createPage(
      db,
      principal,
      { spaceId: personal.id, title, markdown: input.markdown, isMemory: true },
      meta,
    );
    return { page: created, outcome: "created" };
  }
  const merged = !input.id;
  const updated = await editPage(
    db,
    principal,
    targetId,
    {
      mode: merged ? "append" : "replace",
      markdown: input.markdown,
      ...(merged || !title ? {} : { title }),
    },
    meta,
  );
  return { page: updated, outcome: merged ? "merged" : "updated" };
}

/** Moves a memory to the trash, where its owner can restore it. Only memories, never other notes. */
export async function forget(db: Database, principal: Principal, id: string, meta?: RequestMeta) {
  const [row] = await db
    .select({ id: page.id, title: page.title })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(and(myMemories(principal), eq(page.id, id)))
    .limit(1);
  if (!row) throw notFound("Memory");
  await trashPage(db, principal, id, meta);
  return row;
}

export type MemorySettings = {
  /** The person's own switch. */
  aiMemoryEnabled: boolean;
  /** The workspace switch set by admins; when off, the personal switch has no effect. */
  workspaceAiMemoryEnabled: boolean;
};

export async function getMemorySettings(db: Database, principal: Principal): Promise<MemorySettings> {
  const policy = await workspacePolicy(db, principal);
  return { aiMemoryEnabled: policy.personalMemoryEnabled, workspaceAiMemoryEnabled: policy.aiMemoryEnabled };
}

/** The person's own AI memory switch. Only in the app, never through an AI client. */
export async function setMemorySettings(
  db: Database,
  principal: Principal,
  input: { aiMemoryEnabled: boolean },
  meta?: RequestMeta,
): Promise<MemorySettings> {
  assert(principal.via === "session", "Change AI memory settings in Octavo in your browser.");
  await db
    .insert(memberSettings)
    .values({
      organizationId: principal.organizationId,
      userId: principal.userId,
      aiMemoryEnabled: input.aiMemoryEnabled,
    })
    .onConflictDoUpdate({
      target: [memberSettings.organizationId, memberSettings.userId],
      set: { aiMemoryEnabled: input.aiMemoryEnabled, updatedAt: new Date() },
    });
  // Admins can see who opted out of AI memory (a setting, not content), which helps when supporting people.
  await appendAudit(
    db,
    principal,
    { action: "settings.ai_memory_personal", metadata: { aiMemoryEnabled: input.aiMemoryEnabled } },
    meta,
  );
  forgetWorkspacePolicy(principal);
  return getMemorySettings(db, principal);
}
