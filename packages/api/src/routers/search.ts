import { appendAudit } from "@octavo/core/audit";
import {
  MAX_ALTERNATIVES,
  reindexWorkspace,
  searchStatus,
  searchWithMode,
  suggestPages,
} from "@octavo/core/search/index";
import { REVIEW_STATES } from "@octavo/core/review-state";
import { z } from "zod";
import { adminProcedure, authedProcedure } from "../procedures.ts";
import { hasScope } from "@octavo/core/principal";
import { IdSchema, SearchAreaSchema, SpaceColorSchema } from "../schemas.ts";

const PageRefSchema = z.object({
  id: z.string(),
  title: z.string(),
  icon: z.string().nullable(),
  spaceId: z.string(),
  spaceName: z.string(),
  spaceSlug: z.string(),
  spaceColor: SpaceColorSchema,
  spaceIcon: z.string(),
  /** In the caller's private space; nobody else sees it. */
  isPrivate: z.boolean(),
  /** An AI memory entry. */
  isMemory: z.boolean(),
  status: z.enum(["draft", "published"]),
  /** verified: someone checked the page; changed: edited since; due: to be checked again; null: never checked. */
  review: z.enum(REVIEW_STATES).nullable().optional(),
  url: z.string(),
  updatedAt: z.date(),
});

const PassageSchema = z.object({
  headingPath: z.string(),
  anchor: z.string().nullable().optional(),
  text: z.string(),
  highlights: z.array(z.tuple([z.number().int(), z.number().int()])),
  match: z.enum(["semantic", "keyword", "both"]),
});

const HitSchema = z.object({
  page: PageRefSchema,
  passages: z.array(PassageSchema),
  score: z.number(),
  /** strong: clearly about the query; partial: related; weak: loosely similar. All weak means "not covered". */
  strength: z.enum(["strong", "partial", "weak"]),
});

const QuerySchema = z.string().trim().max(500);

/** `alt=…` once, or `alt[]=…` repeated. */
const AlternativesSchema = z
  .union([QuerySchema.min(1), z.array(QuerySchema.min(1)).max(MAX_ALTERNATIVES)])
  .transform((alt) => (typeof alt === "string" ? [alt] : alt));

const DAY = 86_400_000;
const UPDATED_WITHIN = { week: 7 * DAY, month: 31 * DAY, year: 366 * DAY } as const;

export const searchRouter = {
  query: authedProcedure
    .route({
      method: "GET",
      path: "/search",
      summary: "Search the wiki (semantic + keyword), grouped by page with the matching passages",
      description:
        "Results only include pages the caller can read. `mode` is `keyword` when semantic search is unavailable. " +
        `AI clients should pass up to ${MAX_ALTERNATIVES} other phrasings of the same question as \`alt[]\` ` +
        "(the question in the other language the wiki is written in, the words a page would likely use, its likely " +
        "title): each is searched like `q`, and the results are merged into one list with one strength per page.",
      tags: ["Search"],
    })
    .input(
      z.object({
        q: QuerySchema,
        /** Other phrasings of the same question, searched together with `q`. */
        alt: AlternativesSchema.optional(),
        spaceId: IdSchema.optional(),
        /** all (default): shared wiki and your private notes; wiki; private (notes and memory); memory. */
        scope: SearchAreaSchema.default("all"),
        /** Only pages changed within the last week, month or year. */
        updated: z.enum(["week", "month", "year"]).optional(),
        limit: z.coerce.number().int().min(1).max(50).optional(),
      }),
    )
    .output(
      z.object({ hits: z.array(HitSchema), mode: z.enum(["hybrid", "keyword"]), reranked: z.boolean() }),
    )
    .handler(async ({ context, input }) => {
      const result = await searchWithMode(context.db, context.principal, {
        query: input.q,
        ...(input.alt?.length ? { alternatives: input.alt } : {}),
        scope: input.scope,
        ...(input.spaceId ? { spaceId: input.spaceId } : {}),
        ...(input.updated ? { updatedAfter: new Date(Date.now() - UPDATED_WITHIN[input.updated]) } : {}),
        ...(input.limit ? { limit: input.limit } : {}),
      });
      if (context.principal.via !== "session") {
        // Hits in the private space put the call into the person's own AI access log (counts only).
        const privateCount = result.hits.filter((h) => h.page.isPrivate).length;
        await appendAudit(
          context.db,
          context.principal,
          {
            action: "ai.search",
            // Searches that reach private notes keep their words, alternatives included, out of the audit log.
            metadata: {
              ...(input.scope !== "wiki" && hasScope(context.principal, "notes")
                ? {}
                : { query: input.q, ...(input.alt?.length ? { alternatives: input.alt } : {}) }),
              ...(input.alt?.length ? { alternativeCount: input.alt.length } : {}),
              scope: input.scope,
              results: result.hits.length,
              resultCount: result.hits.length,
              ...(context.principal.client ? { client: context.principal.client } : {}),
              ...(privateCount || input.scope === "private" || input.scope === "memory"
                ? { private: true, privateCount }
                : {}),
            },
          },
          context.meta,
        );
      }
      return result;
    }),

  suggest: authedProcedure
    .route({
      method: "GET",
      path: "/search/suggest",
      summary: "Pages whose title matches what was typed so far (for quick jump)",
      tags: ["Search"],
    })
    .input(
      z.object({
        q: QuerySchema,
        scope: SearchAreaSchema.default("all"),
        limit: z.coerce.number().int().min(1).max(20).optional(),
      }),
    )
    .output(z.array(PageRefSchema))
    .handler(({ context, input }) =>
      suggestPages(context.db, context.principal, {
        query: input.q,
        scope: input.scope,
        ...(input.limit ? { limit: input.limit } : {}),
      }),
    ),

  status: authedProcedure
    .route({
      method: "GET",
      path: "/search/status",
      summary: "Health of the search index: embedding provider, counts, pending work, last error",
      tags: ["Search"],
    })
    .output(
      z.object({
        provider: z.string(),
        model: z.string().nullable(),
        dimensions: z.number().nullable(),
        state: z.enum(["disabled", "loading", "ready", "degraded"]),
        error: z.string().nullable(),
        chunks: z.number(),
        embeddedChunks: z.number(),
        pages: z.object({ total: z.number(), indexed: z.number(), pending: z.number(), failed: z.number() }),
        lastError: z
          .object({ message: z.string(), pageId: z.string(), pageTitle: z.string(), at: z.date() })
          .nullable(),
      }),
    )
    .handler(({ context }) => searchStatus(context.db, context.principal)),

  reindex: adminProcedure
    .route({
      method: "POST",
      path: "/search/reindex",
      summary: "Re-index every page of the workspace (admins)",
      tags: ["Search"],
    })
    .output(z.object({ queued: z.number() }))
    .handler(({ context }) => reindexWorkspace(context.db, context.principal, context.meta)),
};
