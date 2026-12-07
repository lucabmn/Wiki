import type { McpServer } from "@modelcontextprotocol/server";
import { invalid } from "@octavo/core/errors";
import {
  forget,
  MAX_TIMELINE_SIDE,
  type MemorySummary,
  memoryIndexOf,
  memoryTimeline,
  remember,
} from "@octavo/core/memory";
import { aiWriteDenial } from "@octavo/core/access";
import { type MemoryOffReason, memoryOffText, renderMemoryTimeline } from "@octavo/core/memory-index";
import { MEMORY_KIND_INFO, MEMORY_KINDS } from "@octavo/core/memory-kinds";
import { HANDOFF_DEFAULT_DAYS, MAX_EXPIRES_IN_DAYS, MAX_MEMORY_TAGS } from "@octavo/core/memory-options";
import { workspacePolicy } from "@octavo/core/principal";
import { z } from "zod";
import { pageUrl, type ToolContext } from "../context.ts";
import { iso, redactionNote, titleOf, wikiLinkNote } from "../format.ts";
import { memoryUrl, runTool } from "../guard.ts";
import { parsePageRef } from "../resolve.ts";
import {
  alternativesParam,
  MatchStrength,
  SearchOutcome,
  searchArea,
  searchResultLines,
  searchSummary,
} from "./read.ts";
import { markdownParam } from "./write.ts";

const MemoryKindParam = z.enum(MEMORY_KINDS);

const memoryIndexItem = z.object({
  id: z.string(),
  title: z.string(),
  kind: MemoryKindParam.nullable(),
  firstLine: z.string(),
  tokens: z.number().describe("Approximate tokens of the full entry: what fetching it costs."),
  createdAt: z.string(),
  updatedAt: z.string(),
  updatedVia: z.string().nullable(),
  url: z.string(),
  anchor: z.boolean().describe("The entry a timeline (around) is centred on."),
  pinned: z.boolean().describe("Pinned by the person: always relevant."),
  tags: z.array(z.string()),
  expiresAt: z.string().nullable(),
});

const recallOutput = z.object({
  query: z.string().nullable(),
  around: z.string().nullable().describe("With around: the id of the entry the timeline is centred on."),
  memories: z
    .array(memoryIndexItem)
    .describe(
      "Without a query: the memory index, most recently updated first; with around: the timeline, oldest first.",
    ),
  total: z.number().describe("Index: entries matching the filters in total. Timeline: entries shown."),
  handoff: memoryIndexItem
    .nullable()
    .describe("Index without filters: the latest handoff of the last 14 days, to continue from."),
  tagsInUse: z
    .array(z.object({ tag: z.string(), count: z.number() }))
    .describe("Index: the tags in use, most used first; reuse them in remember."),
  memoryEnabled: z
    .boolean()
    .describe(
      "False while AI memory is off for the person (turned off, or not turned on yet): no memory entries to recall, remember stores nothing.",
    ),
  results: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        url: z.string(),
        memory: z.boolean(),
        updatedAt: z.string(),
        strength: MatchStrength,
        passages: z.array(z.object({ headingPath: z.string(), text: z.string() })),
      }),
    )
    .describe("With a query: matching memories and private notes, best first."),
  ...SearchOutcome,
});

const rememberOutput = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  kind: MemoryKindParam.nullable(),
  outcome: z
    .enum(["created", "updated", "merged"])
    .describe("merged: a memory with this title existed and the content was added to it."),
  tags: z.array(z.string()),
  expiresAt: z.string().nullable().describe("When the entry expires (hidden from you, then deleted)."),
  links: z.array(z.object({ title: z.string(), pageId: z.string().nullable() })),
  redacted: z.number().describe("Secrets removed before storing; they were not saved anywhere."),
  similar: z
    .array(z.object({ id: z.string(), title: z.string() }))
    .describe("New entries only: existing memories that are probably about the same topic."),
});

const forgetOutput = z.object({ id: z.string(), title: z.string() });

type RecallResult = z.infer<typeof recallOutput>;

const KIND_TEXT = MEMORY_KINDS.map((k) => `${k} (${MEMORY_KIND_INFO[k].hint})`).join(", ");

/** "2026-11-30" or a full ISO timestamp. */
const DateParam = z
  .string()
  .trim()
  .max(40)
  .refine(
    (v) =>
      /^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(v) && !Number.isNaN(Date.parse(v)),
    {
      message: 'Use an ISO date such as "2026-11-30" or "2026-11-30T14:00:00Z".',
    },
  );

/** A bare date in `until` includes that whole day. */
function parseDate(value: string, endOfDay: boolean): Date {
  const date = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  return endOfDay && value.length === 10 ? new Date(date.getTime() + 86_400_000) : date;
}

export function registerMemoryTools(server: McpServer, ctx: ToolContext) {
  const indexItem = (m: MemorySummary, anchorId: string | null = null) => ({
    id: m.id,
    title: titleOf(m.title),
    kind: m.kind,
    firstLine: m.firstLine,
    tokens: m.tokens,
    createdAt: iso(m.createdAt),
    updatedAt: iso(m.updatedAt),
    updatedVia: m.updatedVia,
    url: pageUrl(ctx, m.id),
    anchor: m.id === anchorId,
    pinned: m.pinned,
    tags: m.tags,
    expiresAt: m.expiresAt ? iso(m.expiresAt) : null,
  });

  server.registerTool(
    "recall",
    {
      title: "Recall",
      description:
        "Look into your memory of this person and their private notes. Without a query: a compact index of " +
        "everything you remembered before (kind, title, tags, id, age, client, approximate tokens, first line), " +
        "with the latest handoff and the entries the person pinned on top and the tags in use, so call it at the " +
        "start of a conversation to know what you already know; narrow it with kind, tag, since and until. " +
        "With around (an entry's id): the entries created just before and after it, to see what was going on at " +
        "the time. With a query: meaning-and-keyword search over your memory and the person's private notes only " +
        "(search covers the company wiki too). Read entries in full with fetch (several at once with ids).",
      inputSchema: z.object({
        query: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .optional()
          .describe('What to look for, e.g. "preferred report format" or "project Atlas status".'),
        alternatives: alternativesParam({
          query: "Wie wollte sie den Bericht haben?",
          alternatives: ["How did she want the report?", "report format preferences"],
        }),
        limit: z.number().int().min(1).max(25).default(8).describe("Maximum results for a query."),
        kind: MemoryKindParam.optional().describe("Index or timeline: only entries of this kind."),
        tag: z.string().trim().min(1).max(100).optional().describe("Index: only entries with this tag."),
        since: DateParam.optional().describe("Index: only entries updated on or after this ISO date."),
        until: DateParam.optional().describe("Index: only entries updated before the end of this ISO date."),
        around: z
          .string()
          .trim()
          .min(1)
          .max(2000)
          .optional()
          .describe("A memory id (or URL): show the entries created just before and after it, oldest first."),
        before: z
          .number()
          .int()
          .min(0)
          .max(MAX_TIMELINE_SIDE)
          .optional()
          .describe("With around: how many earlier entries (default 3)."),
        after: z
          .number()
          .int()
          .min(0)
          .max(MAX_TIMELINE_SIDE)
          .optional()
          .describe("With around: how many later entries (default 3)."),
      }),
      outputSchema: recallOutput,
      annotations: { title: "Recall", readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ query, alternatives, limit, kind, tag, since, until, around, before, after }) =>
      runTool<RecallResult>(
        ctx,
        {
          action: "ai.recall",
          access: "notes_read",
          // Counts and flags only: a kind or tag filter says what the person's memory is about.
          request: {
            withQuery: Boolean(query),
            limit,
            ...(query && alternatives?.length ? { alternativeCount: alternatives.length } : {}),
            ...(around ? { timeline: true } : {}),
          },
        },
        async () => {
          if (query && (around || kind || tag || since || until)) {
            throw invalid(
              "mcp.recall_arguments",
              "A query searches your memory and the private notes; it cannot be combined with around, kind, tag, " +
                "since or until. Leave out query to list or narrow the index, or search without these filters.",
            );
          }
          if (around && (since || until || tag)) {
            throw invalid(
              "mcp.recall_arguments",
              "around already picks the time: leave out since, until and tag (kind may stay).",
            );
          }
          if (!around && (before !== undefined || after !== undefined)) {
            throw invalid(
              "mcp.recall_arguments",
              "before and after only work with around (the id of the entry to centre on).",
            );
          }
          const sinceDate = since ? parseDate(since, false) : undefined;
          const untilDate = until ? parseDate(until, true) : undefined;
          if (sinceDate && untilDate && sinceDate >= untilDate) {
            throw invalid("mcp.recall_arguments", "since must be earlier than until.");
          }
          const empty = { results: [], mode: "hybrid" as const, best: "none" as const };
          // While memory is off (workspace, person, or not decided yet) memory entries do not exist for AI
          // clients: say why instead of showing old entries. A query still searches the private notes.
          const policy = await workspacePolicy(ctx.db, ctx.principal);
          const offReason = aiWriteDenial(ctx.principal, policy, "personal") as MemoryOffReason | null;
          const indexExtras = { handoff: null, tagsInUse: [], memoryEnabled: !offReason };
          if (offReason && !query) {
            return {
              text: memoryOffText(offReason, memoryUrl(ctx)),
              structured: {
                query: null,
                around: null,
                memories: [],
                total: 0,
                ...empty,
                ...indexExtras,
              },
              metadata: {
                resultCount: 0,
                memoryOff: true,
                ...(offReason === "memoryUndecided" ? { memoryUndecided: true } : {}),
              },
              private: true,
            };
          }

          if (around) {
            const timeline = await memoryTimeline(ctx.db, ctx.principal, {
              around: parsePageRef(around),
              before,
              after,
              kind,
            });
            const all = [...timeline.before, timeline.anchor, ...timeline.after];
            return {
              text: renderMemoryTimeline({ ...timeline, kind }),
              structured: {
                query: null,
                around: timeline.anchor.id,
                memories: all.map((m) => indexItem(m, timeline.anchor.id)),
                total: all.length,
                ...empty,
                ...indexExtras,
              },
              metadata: { resultCount: all.length },
              private: true,
            };
          }

          if (!query) {
            const index = await memoryIndexOf(ctx.db, ctx.principal, {
              kind,
              tag,
              since: sinceDate,
              until: untilDate,
            });
            return {
              text: index.text,
              structured: {
                query: null,
                around: null,
                memories: index.items.map((m) => indexItem(m)),
                total: index.total,
                ...empty,
                handoff: index.handoff ? indexItem(index.handoff) : null,
                tagsInUse: index.tags,
                memoryEnabled: true,
              },
              metadata: { resultCount: index.items.length },
              private: true,
            };
          }

          const {
            results: hits,
            mode,
            best,
          } = await searchArea(ctx, {
            query,
            alternatives,
            area: "private",
            limit,
          });
          const results = hits.map((h) => ({
            id: h.id,
            title: h.title,
            url: h.url,
            memory: h.memory,
            updatedAt: h.updatedAt,
            strength: h.strength,
            passages: h.passages,
          }));
          const summary = searchSummary({
            query,
            where: "your memory and the private notes",
            count: hits.length,
            mode,
            best,
            noun: ["match", "matches"],
            fetchHint: "Passages are excerpts; fetch an id for the whole entry.",
          });
          const offNote = offReason
            ? "\nAI memory is off for this person, so only their other private notes were searched."
            : "";
          const text =
            (hits.length
              ? [summary, ...searchResultLines(hits)].join("\n")
              : `${summary}Nothing in your memory or the private notes matches. Try other words, or search the company wiki with search.`) +
            offNote;
          return {
            text,
            structured: { query, around: null, memories: [], total: 0, results, mode, best, ...indexExtras },
            metadata: { resultCount: results.length, mode, best },
            private: true,
          };
        },
      ),
  );

  server.registerTool(
    "remember",
    {
      title: "Remember",
      description:
        "Keep something for later conversations in your memory of this person: a page in their private space " +
        "that only they can see, read, edit and delete. Worth remembering: stable facts about their work and " +
        "role, preferences (how they like answers, tools they use), decisions and why they were made, ongoing " +
        "work and where it stands. One topic per memory, with a short, specific title, a kind and tags (reuse " +
        "the tags recall lists). To change a memory, pass its id (from recall); the content then replaces the old " +
        "text, so include what should stay. Without an id, a memory with the same title is added to rather than " +
        "duplicated. At the end of a longer conversation, write a handoff (kind handoff): what was done, what " +
        "you learned, the open next steps. Never store passwords, API keys, tokens or other secrets: they are " +
        "removed before anything is saved, and text in <private>…</private> is never stored. Never store special " +
        "categories of personal data (health, religion or beliefs, political opinions, trade union membership, " +
        "sexual orientation, ethnic origin, biometric or genetic data, criminal records) or private life; about " +
        "other people only what the work needs. When the person asks you to forget something, forget it.",
      inputSchema: z.object({
        title: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .describe('Short and specific, e.g. "Report format preferences" or "Project Atlas: status".'),
        content: markdownParam("What to remember").describe(
          "What to remember, in Markdown. Write it so it makes sense on its own months later: who, what, " +
            "when, why. Link related pages and memories with [[Page title]].",
        ),
        kind: MemoryKindParam.optional().describe(
          `What the memory is: ${KIND_TEXT}. When updating, leave out to keep the current kind.`,
        ),
        tags: z
          .array(z.string().trim().min(1).max(100))
          .max(MAX_MEMORY_TAGS)
          .optional()
          .describe(
            `Up to ${MAX_MEMORY_TAGS} short topic tags, e.g. ["atlas", "reporting"]; reuse tags recall lists. Stored in ` +
              "lower case. Updating by id replaces the tags; leave out to keep them.",
          ),
        expires_in_days: z
          .number()
          .int()
          .min(1)
          .max(MAX_EXPIRES_IN_DAYS)
          .nullable()
          .optional()
          .describe(
            "For things that stop mattering: after this many days the entry is hidden from you and deleted. " +
              `A handoff expires after ${HANDOFF_DEFAULT_DAYS} days unless you set this; null removes an expiry.`,
          ),
        id: z
          .string()
          .trim()
          .min(1)
          .max(2000)
          .optional()
          .describe("An existing memory's id (or URL) to update instead of creating a new one."),
      }),
      outputSchema: rememberOutput,
      annotations: {
        title: "Remember",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ title, content, kind, tags, expires_in_days, id }) =>
      runTool(
        ctx,
        {
          action: "ai.remember",
          access: "notes_write",
          // Counts only: kind, tags and redactions say what an entry is about.
          request: { update: Boolean(id), chars: content.length },
        },
        async () => {
          const result = await remember(
            ctx.db,
            ctx.principal,
            {
              title,
              markdown: content,
              ...(kind ? { kind } : {}),
              ...(tags ? { tags } : {}),
              ...(expires_in_days !== undefined ? { expiresInDays: expires_in_days } : {}),
              ...(id ? { id: parsePageRef(id) } : {}),
            },
            ctx.meta,
          );
          const memory = result.page;
          const url = pageUrl(ctx, memory.id);
          const verb = {
            created: "Remembered",
            updated: "Updated the memory",
            merged: "Added to the existing memory",
          }[result.outcome];
          const similar = result.similar.map((s) => ({ id: s.id, title: titleOf(s.title) }));
          const notes = [
            redactionNote(result.redacted),
            similar.length
              ? `Similar entries exist: ${similar.map((s) => `"${s.title}" (id: ${s.id})`).join(", ")}. If this belongs to one of them, update it with its id and forget this one.`
              : "",
          ].filter(Boolean);
          return {
            text:
              `${verb} "${titleOf(memory.title)}"${memory.memoryKind ? ` (${memory.memoryKind})` : ""}` +
              `${memory.memoryTags.length ? ` ${memory.memoryTags.map((t) => `#${t}`).join(" ")}` : ""}.` +
              `${memory.expiresAt ? ` Expires ${memory.expiresAt.toISOString().slice(0, 10)}.` : ""}` +
              `\nid: ${memory.id}\nurl: ${url}` +
              wikiLinkNote(memory.wikiLinks) +
              (notes.length ? `\n${notes.join("\n")}` : ""),
            structured: {
              id: memory.id,
              title: titleOf(memory.title),
              url,
              kind: memory.memoryKind,
              outcome: result.outcome,
              tags: memory.memoryTags,
              expiresAt: memory.expiresAt ? iso(memory.expiresAt) : null,
              links: memory.wikiLinks,
              redacted: result.redacted,
              similar,
            },
            metadata: {
              outcome_kind: result.outcome,
              ...(similar.length ? { similarCount: similar.length } : {}),
            },
            private: true,
          };
        },
      ),
  );

  server.registerTool(
    "forget",
    {
      title: "Forget",
      description:
        "Remove one of your memory entries because it is wrong, outdated or the person asked you to forget it. " +
        "It moves to the trash in Octavo, where the person can restore it. Only works on memory entries, not " +
        "on other notes or wiki pages. To correct a memory, prefer remember with its id.",
      inputSchema: z.object({
        id: z.string().trim().min(1).max(2000).describe("The memory's id (or URL) from recall."),
      }),
      outputSchema: forgetOutput,
      annotations: {
        title: "Forget",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ id: ref }) =>
      runTool(ctx, { action: "ai.forget", access: "notes_write", request: {} }, async () => {
        const row = await forget(ctx.db, ctx.principal, parsePageRef(ref), ctx.meta);
        return {
          text: `Moved the memory "${titleOf(row.title)}" to the trash. The person can restore it from the trash in Octavo.`,
          structured: { id: row.id, title: titleOf(row.title) },
          private: true,
        };
      }),
  );
}
