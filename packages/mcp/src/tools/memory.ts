import type { McpServer } from "@modelcontextprotocol/server";
import { forget, listMemories, remember } from "@octavo/core/memory";
import { z } from "zod";
import { pageUrl, type ToolContext } from "../context.ts";
import { iso, plural, titleOf, viaText, when, wikiLinkNote } from "../format.ts";
import { runTool } from "../guard.ts";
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

/** The index stays small enough to read at the start of every conversation. */
const INDEX_LIMIT = 100;

const memoryIndexItem = z.object({
  id: z.string(),
  title: z.string(),
  firstLine: z.string(),
  updatedAt: z.string(),
  updatedVia: z.string().nullable(),
  url: z.string(),
});

const recallOutput = z.object({
  query: z.string().nullable(),
  memories: z
    .array(memoryIndexItem)
    .describe("Without a query: the memory index, most recently updated first."),
  total: z.number().describe("Number of memory entries in total."),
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
  outcome: z
    .enum(["created", "updated", "merged"])
    .describe("merged: a memory with this title existed and the content was added to it."),
  links: z.array(z.object({ title: z.string(), pageId: z.string().nullable() })),
});

const forgetOutput = z.object({ id: z.string(), title: z.string() });

type RecallResult = z.infer<typeof recallOutput>;

export function registerMemoryTools(server: McpServer, ctx: ToolContext) {
  server.registerTool(
    "recall",
    {
      title: "Recall",
      description:
        "Look into your memory of this person and their private notes. Without a query: a compact index of " +
        "everything you remembered before (title, first line, last update), so call it at the start of a " +
        "conversation to know what you already know. With a query: meaning-and-keyword search over your memory " +
        "and the person's private notes only (search covers the company wiki too). Read an entry in full with fetch.",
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
      }),
      outputSchema: recallOutput,
      annotations: { title: "Recall", readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ query, alternatives, limit }) =>
      runTool<RecallResult>(
        ctx,
        {
          action: "ai.recall",
          access: "notes_read",
          request: {
            withQuery: Boolean(query),
            limit,
            ...(query && alternatives?.length ? { alternativeCount: alternatives.length } : {}),
          },
        },
        async () => {
          if (!query) {
            const { items, total } = await listMemories(ctx.db, ctx.principal, { limit: INDEX_LIMIT });
            const memories = items.map((m) => ({
              id: m.id,
              title: titleOf(m.title),
              firstLine: m.firstLine,
              updatedAt: iso(m.updatedAt),
              updatedVia: m.updatedVia,
              url: pageUrl(ctx, m.id),
            }));
            const text = memories.length
              ? [
                  `Your memory of this person: ${plural(total, "entry", "entries")}${total > memories.length ? ` (the ${memories.length} most recent shown)` : ""}, most recently updated first. Fetch an id for the full text; pass the id to remember to update an entry.`,
                  ...memories.map(
                    (m) =>
                      `- ${m.title} (id: ${m.id}, ${when(new Date(m.updatedAt))}${viaText(m.updatedVia)})${m.firstLine && m.firstLine !== m.title ? `: ${m.firstLine}` : ""}`,
                  ),
                ].join("\n")
              : "Your memory is empty: nothing has been remembered for this person yet. Use remember when you learn something worth keeping for later conversations.";
            return {
              text,
              structured: { query: null, memories, total, results: [], mode: "hybrid", best: "none" },
              metadata: { resultCount: memories.length },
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
          const text = hits.length
            ? [summary, ...searchResultLines(hits)].join("\n")
            : `${summary}Nothing in your memory or the private notes matches. Try other words, or search the company wiki with search.`;
          return {
            text,
            structured: { query, memories: [], total: 0, results, mode, best },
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
        "work and where it stands. One topic per memory, with a short, specific title. To change a memory, " +
        "pass its id (from recall); the content then replaces the old text, so include what should stay. " +
        "Without an id, a memory with the same title is added to rather than duplicated. Never store " +
        "passwords, API keys, tokens or other secrets.",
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
    ({ title, content, id }) =>
      runTool(
        ctx,
        {
          action: "ai.remember",
          access: "notes_write",
          request: { update: Boolean(id), chars: content.length },
        },
        async () => {
          const result = await remember(
            ctx.db,
            ctx.principal,
            { title, markdown: content, ...(id ? { id: parsePageRef(id) } : {}) },
            ctx.meta,
          );
          const memory = result.page;
          const url = pageUrl(ctx, memory.id);
          const verb = {
            created: "Remembered",
            updated: "Updated the memory",
            merged: "Added to the existing memory",
          }[result.outcome];
          return {
            text: `${verb} "${titleOf(memory.title)}".\nid: ${memory.id}\nurl: ${url}${wikiLinkNote(memory.wikiLinks)}`,
            structured: {
              id: memory.id,
              title: titleOf(memory.title),
              url,
              outcome: result.outcome,
              links: memory.wikiLinks,
            },
            metadata: { outcome_kind: result.outcome },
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
