import type { McpServer } from "@modelcontextprotocol/server";
import { aiWriteMode, canEditPages } from "@octavo/core/access";
import { DomainError } from "@octavo/core/errors";
import { linksOf, type LinkedPage } from "@octavo/core/links";
import { recordMemoryReads } from "@octavo/core/memory";
import { changedSince, getPage, pageTree } from "@octavo/core/pages";
import { hasScope, workspacePolicy } from "@octavo/core/principal";
import { REVIEW_STATES, type ReviewState } from "@octavo/core/review-state";
import { reviewsOf } from "@octavo/core/reviews";
import {
  type HitStrength,
  MAX_ALTERNATIVES,
  type SearchArea,
  type SearchMode,
  searchWithMode,
} from "@octavo/core/search/index";
import { listSpaces } from "@octavo/core/spaces";
import { z } from "zod";
import { pageUrl, spaceUrl, type ToolContext } from "../context.ts";
import { areaOf, iso, oneLine, plural, titleOf, viaText, when } from "../format.ts";
import { runTool, ToolFailure } from "../guard.ts";
import { pageNotFound, parsePageRef, PRIVATE_SPACE_REF, privateSpace, resolveSpace } from "../resolve.ts";

/** Keeps a single fetch well below the tool-result limits of common clients. */
export const MAX_FETCH_CHARS = 60_000;
const MAX_TREE_PAGES = 500;
/** Links listed in the text of a fetch result; the structured result has all of them. */
const MAX_LINKS_IN_TEXT = 25;

const readOnly = { readOnlyHint: true, openWorldHint: false } as const;

export const SpaceRef = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .describe('A space id, slug or exact name from list_spaces, e.g. "engineering" or "Sales Playbook".');

const PageRef = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .describe("A page id from search, list_pages or recall, or the page URL.");

const SpaceSummary = z.object({ id: z.string(), name: z.string(), url: z.string() });

const Flags = {
  private: z.boolean().describe("In the person's private space; nobody else can see it."),
  memory: z.boolean().describe("One of your memory entries."),
};

export const MatchStrength = z
  .enum(["strong", "partial", "weak"])
  .describe(
    '"strong": likely answers the query. "partial": related, may not answer it. "weak": only loosely related.',
  );

const Review = z
  .enum(REVIEW_STATES)
  .nullable()
  .describe(
    '"verified": someone at the company checked the page and it is unchanged since. "changed": edited after the ' +
      'check. "due": the check is out of date. null: never checked.',
  );

const REVIEW_TEXT: Record<ReviewState, string> = {
  verified: "checked",
  changed: "edited since it was checked",
  due: "check out of date",
};

/** Other phrasings of the question; shared by `search` and `recall`. */
export function alternativesParam(example: { query: string; alternatives: string[] }) {
  return z
    .array(z.string().trim().min(1).max(500))
    .max(MAX_ALTERNATIVES)
    .optional()
    .describe(
      `Up to ${MAX_ALTERNATIVES} other phrasings of the same question, searched together with query and merged ` +
        "into one ranked list. Send them with almost every question: the pages may be written in another language " +
        "than the person writes in, and they use their own words (official or technical terms where people use " +
        "everyday ones), so the person's wording alone often misses the right page. Good alternatives: the same " +
        "question in the other language the pages are written in, the question in the words a page about it would " +
        "use, and that page's likely title. Each must be the same question; do not add other topics. They help find " +
        "pages but cannot make a page a strong match on their own. Not needed for exact names, codes or titles. " +
        `Example: query "${example.query}", alternatives ${JSON.stringify(example.alternatives)}.`,
    );
}

/** Fields shared by the results of `search` and `recall`. */
export const SearchOutcome = {
  mode: z
    .enum(["hybrid", "keyword"])
    .describe(
      '"keyword": meaning-based search was unavailable, so pages using other words or another language may be missing.',
    ),
  best: z
    .enum(["strong", "partial", "weak", "none"])
    .describe(
      'The best result\'s match. "weak" or "none": what was searched probably does not cover the query.',
    ),
};

const searchOutput = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      url: z.string(),
      text: z.string().describe("The best matching passage."),
      space: SpaceSummary,
      ...Flags,
      status: z.enum(["draft", "published"]),
      review: Review,
      updatedAt: z.string(),
      score: z.number(),
      strength: MatchStrength,
      passages: z.array(z.object({ headingPath: z.string(), text: z.string() })),
    }),
  ),
  ...SearchOutcome,
});

const LinkSummary = z.object({ id: z.string(), title: z.string(), url: z.string(), ...Flags });

const fetchedPage = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  text: z.string().describe("The page content as Markdown."),
  metadata: z.object({
    space: SpaceSummary,
    ...Flags,
    breadcrumb: z.array(z.object({ id: z.string(), title: z.string(), url: z.string() })),
    status: z.enum(["draft", "published"]),
    updatedAt: z.string(),
    updatedBy: z.string().nullable(),
    updatedVia: z.string().nullable().describe('The client that last wrote it, e.g. "Claude".'),
    createdVia: z.string().nullable().describe("The client that created it; null when written in Octavo."),
    aiEditedVia: z
      .string()
      .nullable()
      .describe("The last AI client that wrote it, kept when people edit it afterwards."),
    aiEditedAt: z.string().nullable(),
    review: z
      .object({ state: Review.unwrap(), verifiedAt: z.string(), verifiedBy: z.string().nullable() })
      .nullable()
      .describe("Whether someone at the company checked the page; null: never checked."),
    truncated: z.boolean(),
  }),
  links: z.object({
    outgoing: z.array(LinkSummary).describe("Pages this page links to."),
    backlinks: z.array(LinkSummary).describe("Pages that link to this page."),
  }),
});

/** With `id`: the page's fields at the top level (as always). With `ids`: `pages` and `missing` instead. */
const fetchOutput = fetchedPage.partial().extend({
  pages: z.array(fetchedPage).optional().describe("With ids: the pages read, in the order asked for."),
  missing: z
    .array(z.object({ ref: z.string(), error: z.string() }))
    .optional()
    .describe("With ids: the references that could not be read, and why."),
});

/** Pages per batch fetch: enough to read a handful of memory entries or related pages in one go. */
export const MAX_FETCH_IDS = 10;

const listSpacesOutput = z.object({
  spaces: z.array(
    z.object({
      id: z.string(),
      slug: z.string(),
      name: z.string(),
      description: z.string().nullable(),
      visibility: z.enum(["workspace", "private"]),
      private: z.boolean().describe('The person\'s own private space (also reachable as "private").'),
      pageCount: z.number(),
      canEdit: z
        .boolean()
        .describe("Whether you may create and edit pages here (as the person, within the AI settings)."),
      aiWrite: z
        .enum(["direct", "proposal", "none"])
        .describe(
          '"direct": your changes apply at once. "proposal": they wait for the person\'s approval. "none": read only.',
        ),
      url: z.string(),
    }),
  ),
});

const listPagesOutput = z.object({
  space: SpaceSummary,
  pages: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      parentId: z.string().nullable(),
      depth: z.number().describe("0 for top-level pages (or the children of `parent`)."),
      status: z.enum(["draft", "published"]),
      memory: z.boolean(),
      updatedAt: z.string(),
      url: z.string(),
    }),
  ),
  truncated: z.boolean(),
});

const changesOutput = z.object({
  since: z.string(),
  pages: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      url: z.string(),
      space: z.string(),
      ...Flags,
      excerpt: z.string(),
      updatedAt: z.string(),
      updatedBy: z.string().nullable(),
      updatedVia: z.string().nullable(),
    }),
  ),
});

const AREA_TEXT: Record<SearchArea, string> = {
  all: "the shared wiki and the private notes",
  wiki: "the shared wiki",
  private: "the private notes and memory",
  memory: "your memory",
};

const linkSummary = (ctx: ToolContext, l: LinkedPage) => ({
  id: l.id,
  title: titleOf(l.title),
  url: pageUrl(ctx, l.id),
  private: l.isPrivate,
  memory: l.isMemory,
});

function linkLines(
  label: string,
  links: Array<{ id: string; title: string; memory: boolean; private: boolean }>,
) {
  if (!links.length) return [];
  const shown = links
    .slice(0, MAX_LINKS_IN_TEXT)
    .map((l) => `- ${l.title} (id: ${l.id}${l.memory ? ", memory" : l.private ? ", private" : ""})`);
  const more = links.length > MAX_LINKS_IN_TEXT ? [`- …and ${links.length - MAX_LINKS_IN_TEXT} more`] : [];
  return [`${label}:`, ...shown, ...more];
}

/** Text budget per result in the tool text; the structured result keeps the full passages. */
const FIRST_PASSAGE_CHARS = 1200;
const MORE_PASSAGE_CHARS = 300;
/**
 * A loose match next to clear ones gets one short passage: the right page is sometimes marked weak below wrong
 * clear ones (3% of the answerable eval cases), and a title alone gives the model nothing to notice it by.
 */
const WEAK_PASSAGE_CHARS = 200;

/** Search with the person's knowledge areas; shared by `search` and `recall`. */
export async function searchArea(
  ctx: ToolContext,
  input: {
    query: string;
    alternatives?: string[] | undefined;
    area: SearchArea;
    spaceId?: string | undefined;
    limit: number;
  },
) {
  try {
    const found = await searchWithMode(ctx.db, ctx.principal, {
      query: input.query,
      ...(input.alternatives?.length ? { alternatives: input.alternatives } : {}),
      scope: input.area,
      limit: input.limit,
      ...(input.spaceId ? { spaceId: input.spaceId } : {}),
    });
    const results = found.hits.slice(0, input.limit).map((hit) => ({
      id: hit.page.id,
      title: titleOf(hit.page.title),
      url: pageUrl(ctx, hit.page.id),
      text: hit.passages[0]?.text ?? "",
      space: { id: hit.page.spaceId, name: hit.page.spaceName, url: spaceUrl(ctx, hit.page.spaceSlug) },
      private: hit.page.isPrivate,
      memory: hit.page.isMemory,
      status: hit.page.status,
      review: hit.page.review ?? null,
      updatedAt: iso(new Date(hit.page.updatedAt)),
      score: hit.score,
      strength: hit.strength,
      passages: hit.passages.map((p) => ({ headingPath: p.headingPath, text: p.text })),
    }));
    return { results, mode: found.mode, best: bestOf(results) };
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error("[mcp] search failed", error);
    throw new ToolFailure(
      "unavailable",
      "Search is not available right now. Browse with list_spaces and list_pages, then read pages with fetch.",
    );
  }
}

export type SearchResultItem = Awaited<ReturnType<typeof searchArea>>["results"][number];

const RANK: Record<HitStrength, number> = { strong: 2, partial: 1, weak: 0 };

function bestOf(results: Array<{ strength: HitStrength }>): HitStrength | "none" {
  return results.reduce<HitStrength | "none">(
    (best, r) => (best === "none" || RANK[r.strength] > RANK[best] ? r.strength : best),
    "none",
  );
}

function clip(text: string, max: number): string {
  const line = oneLine(text);
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 40))} …`;
}

/**
 * The first lines the model reads: whether anything clearly matched and whether meaning-based search took
 * part. A model told "8 pages found" tends to answer from them, so loose matches are called out as such.
 */
export function searchSummary(input: {
  query: string;
  where: string;
  count: number;
  mode: SearchMode;
  best: HitStrength | "none";
  noun: [string, string];
  fetchHint: string;
}): string {
  const keyword = input.mode === "keyword";
  const notice = keyword
    ? "Keyword search only: meaning-based search is unavailable right now (the language model is loading or " +
      "not reachable), so pages that use other words or another language may be missing. Try exact terms, " +
      "the other language, or search again in a minute.\n"
    : "";
  if (!input.count) return notice;
  const found = plural(input.count, input.noun[0], input.noun[1]);
  if (input.best === "weak") {
    return (
      notice +
      `Nothing in ${input.where} clearly matches "${input.query}". The ${found} below ` +
      `${input.count === 1 ? "is" : "are"} only loosely ` +
      (keyword
        ? "related; try other words before concluding it is not covered."
        : "related: if they do not answer it, say it is not covered instead of guessing.")
    );
  }
  return (
    notice +
    `${found} in ${input.where} for "${input.query}", best first. Match: strong = likely answers it, ` +
    `partial = related but may not, weak = loosely related. ${input.fetchHint}`
  );
}

export function searchResultLines(results: SearchResultItem[]): string[] {
  const anyClear = results.some((r) => r.strength !== "weak");
  return results.map((r, i) => {
    const where = areaOf({ isPrivate: r.private, isMemory: r.memory, spaceName: r.space.name });
    const draft = r.status === "draft" ? ", draft" : "";
    const review = r.review ? `, ${REVIEW_TEXT[r.review]}` : "";
    // Loose matches next to clear ones get one short passage: enough to notice a right page marked weak.
    const short = anyClear && r.strength === "weak";
    const passages = short ? r.passages.slice(0, 1) : r.passages;
    const budget = (j: number) =>
      short ? WEAK_PASSAGE_CHARS : j === 0 ? FIRST_PASSAGE_CHARS : MORE_PASSAGE_CHARS;
    return [
      `\n${i + 1}. ${r.title} [${r.strength}] (${where}${draft}${review}, updated ${when(new Date(r.updatedAt))})`,
      `   id: ${r.id}  url: ${r.url}`,
      ...passages.map(
        (p, j) => `   > ${p.headingPath ? `[${p.headingPath}] ` : ""}${clip(p.text, budget(j))}`,
      ),
    ].join("\n");
  });
}

type FetchedPage = z.infer<typeof fetchedPage>;

/** One page as `fetch` returns it; the same access checks and errors for a single page and for a batch. */
async function readPage(
  ctx: ToolContext,
  ref: string,
  maxChars: number,
): Promise<{ text: string; structured: FetchedPage }> {
  const id = parsePageRef(ref);
  // Links run alongside the access check; they are only used once the page proved readable.
  const [page, links, reviews] = await Promise.all([
    getPage(ctx.db, ctx.principal, id).catch((error: unknown) => {
      throw error instanceof DomainError && error.code === "NOT_FOUND" ? pageNotFound(ref) : error;
    }),
    linksOf(ctx.db, ctx.principal, id),
    reviewsOf(ctx.db, [id]),
  ]);
  const review = reviews.get(id);
  const markdown = page.contentMarkdown ?? "";
  const truncated = markdown.length > maxChars;
  const content = truncated ? markdown.slice(0, maxChars) : markdown;
  const title = titleOf(page.title);
  const url = pageUrl(ctx, page.id);
  const space = { id: page.space.id, name: page.space.name, url: spaceUrl(ctx, page.space.slug) };
  const breadcrumb = page.breadcrumb.map(({ id, title }) => ({ id, title, url: pageUrl(ctx, id) }));
  const updatedBy = page.updatedByUser?.name ?? null;
  const outgoing = links.outgoing.map((l) => linkSummary(ctx, l));
  const backlinks = links.backlinks.map((l) => linkSummary(ctx, l));
  const memoryFacts = [
    page.memoryKind ? `kind: ${page.memoryKind}` : "",
    page.memoryTags.length ? `tags: ${page.memoryTags.join(", ")}` : "",
    page.expiresAt ? `expires ${iso(page.expiresAt).slice(0, 10)}` : "",
  ].filter(Boolean);
  // Provenance (AI Act Art. 50): who wrote it, kept through later edits by people.
  const aiWritten =
    page.aiEditedVia && page.aiEditedAt && page.aiEditedVia !== page.updatedVia
      ? [`AI-written: last by ${page.aiEditedVia} on ${when(page.aiEditedAt)}`]
      : [];
  const where = page.isMemory
    ? `Your memory (private: only the person can see it)${memoryFacts.length ? `, ${memoryFacts.join(", ")}` : ""}`
    : page.isPrivate
      ? `Private note (only the person can see it)${breadcrumb.length ? ` > ${breadcrumb.map((b) => b.title).join(" > ")}` : ""}`
      : `Space: ${[space.name, ...breadcrumb.map((b) => b.title)].join(" > ")}`;
  const header = [
    `# ${title}`,
    "",
    where,
    `URL: ${url}`,
    `Last updated: ${when(page.updatedAt)}${updatedBy ? ` by ${updatedBy}` : ""}${viaText(page.updatedVia)}`,
    ...aiWritten,
    ...(review
      ? [
          `Checked: ${iso(review.verifiedAt).slice(0, 10)}${review.verifiedByName ? ` by ${review.verifiedByName}` : ""}${review.state === "verified" ? "" : ` (${REVIEW_TEXT[review.state]})`}`,
        ]
      : []),
    ...(page.status === "draft" ? ["Status: draft (not published yet)"] : []),
    "",
    "---",
    "",
  ].join("\n");
  const footer = [
    ...(truncated ? [`[Content cut after ${maxChars} characters. Open ${url} for the rest.]`] : []),
    ...linkLines("Links on this page", outgoing),
    ...linkLines("Linked from", backlinks),
  ];
  return {
    text: `${header}${content || "(This page is empty.)"}${footer.length ? `\n\n---\n${footer.join("\n")}` : ""}`,
    structured: {
      id: page.id,
      title,
      url,
      text: content,
      metadata: {
        space,
        private: page.isPrivate,
        memory: page.isMemory,
        breadcrumb,
        status: page.status,
        updatedAt: iso(page.updatedAt),
        updatedBy,
        updatedVia: page.updatedVia,
        createdVia: page.createdVia,
        aiEditedVia: page.aiEditedVia,
        aiEditedAt: page.aiEditedAt ? iso(page.aiEditedAt) : null,
        review: review
          ? { state: review.state, verifiedAt: iso(review.verifiedAt), verifiedBy: review.verifiedByName }
          : null,
        truncated,
      },
      links: { outgoing, backlinks },
    },
  };
}

/** Memory entries read in full count as used; bookkeeping must never fail the read. */
async function trackMemoryReads(ctx: ToolContext, pages: Array<{ structured: FetchedPage }>) {
  const ids = pages.filter((p) => p.structured.metadata.memory).map((p) => p.structured.id);
  if (!ids.length) return;
  await recordMemoryReads(ctx.db, ctx.principal, ids).catch((error: unknown) => {
    console.warn("[mcp] could not record memory reads", error);
  });
}

/** The page id a ref points to, or null when it is neither an id nor an Octavo page URL. */
function pageIdOf(ref: string): string | null {
  try {
    return parsePageRef(ref);
  } catch {
    return null;
  }
}

/**
 * `fetch` with `ids`: every page checked on its own, exactly as a single fetch; one audit row. Refs are
 * deduplicated by the page they point to (an id and its URL are one page); refs that do not parse and refs
 * beyond the limit come back as missing, so nothing is dropped silently.
 */
function fetchMany(ctx: ToolContext, refs: string[]) {
  const pages: Array<{ ref: string; id: string }> = [];
  const rejected: Array<{ ref: string; error: string }> = [];
  for (const raw of refs) {
    const ref = raw.trim();
    const id = pageIdOf(ref);
    if (!id) rejected.push({ ref, error: `"${ref}" is not a page id or an Octavo page URL.` });
    else if (pages.some((p) => p.id === id)) continue;
    else if (pages.length >= MAX_FETCH_IDS)
      rejected.push({
        ref,
        error: `Not read: at most ${MAX_FETCH_IDS} pages per call. Fetch "${ref}" in another call.`,
      });
    else pages.push({ ref, id });
  }
  // The batch shares the size budget of a single fetch.
  const budget = Math.floor(MAX_FETCH_CHARS / Math.max(pages.length, 1));
  return runTool(
    ctx,
    {
      action: "ai.fetch",
      access: "read",
      // Counts always; the page ids only when no private note was read. Unparsed input is never logged.
      request: { count: pages.length, ...(rejected.length ? { rejectedCount: rejected.length } : {}) },
      publicRequest: { refs: pages.map((p) => p.id) },
    },
    async () => {
      const settled = await Promise.all(
        pages.map(({ ref, id }) =>
          readPage(ctx, id, budget).then(
            (read) => ({ ref, read }),
            (error: unknown) => {
              // Unexpected errors fail the call as they would for a single page.
              if (!(error instanceof DomainError)) throw error;
              // Name the page as the AI asked for it.
              return { ref, error: error.code === "NOT_FOUND" ? pageNotFound(ref).message : error.message };
            },
          ),
        ),
      );
      const found = settled.flatMap((s) => ("read" in s ? [s.read] : []));
      const missing = [
        ...settled.flatMap((s) => ("error" in s ? [{ ref: s.ref, error: s.error }] : [])),
        ...rejected,
      ];
      if (!found.length) throw new ToolFailure("not_found", missing.map((m) => m.error).join("\n"));
      await trackMemoryReads(ctx, found);
      const summary = [
        `${plural(found.length, "page")} read${missing.length ? `, ${missing.length} could not be read:` : "."}`,
        ...missing.map((m) => `- ${m.error}`),
      ].join("\n");
      const text = [summary, ...found.map((f) => f.text)].join("\n\n=====\n\n");
      const privateCount = found.filter((f) => f.structured.metadata.private).length;
      return {
        text,
        structured: { pages: found.map((f) => f.structured), missing },
        metadata: { resultCount: found.length, missingCount: missing.length, privateCount },
        private: privateCount > 0,
      };
    },
  );
}

export function registerReadTools(server: McpServer, ctx: ToolContext) {
  const notes = hasScope(ctx.principal, "notes");
  const scopeParam = z
    .enum(["all", "wiki", "private", "memory"])
    .default("all")
    .describe(
      '"all" (default): the shared wiki and the person\'s private notes together. "wiki": only shared company ' +
        'pages, e.g. when the answer must be official. "private": only the private notes and memory. "memory": only your memory entries.',
    );

  server.registerTool(
    "search",
    {
      title: "Search",
      description:
        (notes
          ? "Search the company wiki and the person's private notes and memory in one go. "
          : "Search the company wiki. ") +
        "Combines meaning-based and keyword search, so a natural question or a few keywords both work. Pass " +
        "alternatives (a translation, the words the pages would use, the likely title) to find pages written in " +
        "another language or with other words than the person's. Returns " +
        "the best pages first with id, URL, where the page lives (a shared space" +
        (notes ? ", a private note or your memory" : "") +
        "), last update, the matching passages and how clearly it matches (strong, partial, weak); when nothing " +
        "matches clearly, the wiki probably does not cover it. Passages are excerpts: call fetch with an id " +
        "before relying on details. Use it first for any question about how the company works (processes, policies, systems, " +
        "customers, how-to guides) or about what the person has noted before.",
      inputSchema: z.object({
        query: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .describe(
            'The question in the person\'s own words, or a few keywords, e.g. "how do I set up the VPN on macOS" ' +
              'or "time off policy".',
          ),
        alternatives: alternativesParam({
          query: "Krankmeldung, was muss ich tun?",
          alternatives: [
            "calling in sick: what do I have to do?",
            "sick leave notification",
            "Sick leave policy",
          ],
        }),
        ...(notes ? { scope: scopeParam } : {}),
        space: SpaceRef.optional().describe("Only search this space. Leave out to search everywhere."),
        limit: z.number().int().min(1).max(25).default(8).describe("Maximum number of pages to return."),
      }),
      outputSchema: searchOutput,
      annotations: { ...readOnly, idempotentHint: true, title: "Search" },
    },
    (args) => {
      const { query, alternatives, space, limit } = args;
      const area: SearchArea = notes ? ((args as { scope?: SearchArea }).scope ?? "all") : "wiki";
      // Words that may concern private notes (alternatives included) stay out of the admins' audit log.
      const request = {
        scope: area,
        space: space ?? null,
        limit,
        ...(area === "wiki" ? { query, ...(alternatives?.length ? { alternatives } : {}) } : {}),
        ...(alternatives?.length ? { alternativeCount: alternatives.length } : {}),
      };
      return runTool(ctx, { action: "ai.search", access: "read", request }, async () => {
        const spaceId = space ? (await resolveSpace(ctx, space)).id : undefined;
        const { results, mode, best } = await searchArea(ctx, { query, alternatives, area, spaceId, limit });
        const privateCount = results.filter((r) => r.private).length;
        const summary = searchSummary({
          query,
          where: AREA_TEXT[area],
          count: results.length,
          mode,
          best,
          noun: ["page", "pages"],
          fetchHint: "Passages are excerpts; fetch an id for the whole page.",
        });
        const text = results.length
          ? [summary, ...searchResultLines(results)].join("\n")
          : `${summary}Nothing in ${AREA_TEXT[area]} matches "${query}". Try other words or a broader query` +
            (area === "all"
              ? ", or browse with list_spaces and list_pages."
              : `, or search with scope "all".`);
        return {
          text,
          structured: { results, mode, best },
          metadata: { resultCount: results.length, privateCount, mode, best },
          private: privateCount > 0 || area === "private" || area === "memory",
        };
      });
    },
  );

  server.registerTool(
    "fetch",
    {
      title: "Read a page",
      description:
        "Read one page in full as Markdown, by the id (or URL) from search, list_pages" +
        (notes ? ", recall" : "") +
        " or a link. Returns title, URL, where it lives, the breadcrumb of parent pages, status, last update " +
        "(and which AI client wrote it), the content, and the page's links: the pages it links to and the pages " +
        "linking to it (backlinks). Follow links to find related details. Cite the returned URL. Pass ids " +
        `instead of id to read up to ${MAX_FETCH_IDS} pages in one call. Very long pages are cut after ` +
        `${MAX_FETCH_CHARS.toLocaleString("en")} characters (shared between the pages of one call).`,
      inputSchema: z.object({
        id: PageRef.optional(),
        ids: z
          .array(PageRef)
          .min(1)
          .max(MAX_FETCH_IDS)
          .optional()
          .describe(
            `Instead of id: up to ${MAX_FETCH_IDS} ids or URLs read in one call, e.g. several memory entries ` +
              "from recall. Pages you cannot read are listed as missing; the others are returned.",
          ),
      }),
      outputSchema: fetchOutput,
      annotations: { ...readOnly, idempotentHint: true, title: "Read a page" },
    },
    ({ id: ref, ids: refs }) => {
      if (refs?.length) return fetchMany(ctx, ref ? [ref, ...refs] : refs);
      // The ref is logged as before for shared pages, but not for private notes or when it is not a page ref.
      const publicRequest = { ref: ref && pageIdOf(ref) ? ref : null };
      return runTool(ctx, { action: "ai.fetch", access: "read", request: {}, publicRequest }, async () => {
        if (!ref)
          throw new ToolFailure("invalid", "Pass the id (or URL) of the page to read, or ids for several.");
        const read = await readPage(ctx, ref, MAX_FETCH_CHARS);
        await trackMemoryReads(ctx, [read]);
        return {
          text: read.text,
          structured: read.structured,
          target: { type: "page", id: read.structured.id, label: read.structured.title },
          private: read.structured.metadata.private,
        };
      });
    },
  );

  server.registerTool(
    "list_spaces",
    {
      title: "List spaces",
      description:
        "List the spaces (top-level areas such as Engineering or People) the person can see, with id, slug, " +
        "name, description, page count, whether they may edit there, and URL." +
        (notes ? ' The person\'s private space is listed first; tools also accept "private" for it.' : "") +
        " Use it to discover what the wiki covers, to narrow search, or to choose where create_page puts a page.",
      inputSchema: z.object({}),
      outputSchema: listSpacesOutput,
      annotations: { ...readOnly, idempotentHint: true, title: "List spaces" },
    },
    () =>
      runTool(ctx, { action: "ai.list_spaces", access: "read", request: {} }, async () => {
        if (notes) await privateSpace(ctx);
        const rows = await listSpaces(ctx.db, ctx.principal);
        const policy = await workspacePolicy(ctx.db, ctx.principal);
        const spaces = rows.map((s) => {
          const personEdits = canEditPages(s.access, ctx.principal, s.kind);
          const aiWrite = personEdits ? aiWriteMode(ctx.principal, policy, s) : ("none" as const);
          return {
            id: s.id,
            slug: s.slug,
            name: s.name,
            description: s.description,
            visibility: s.visibility,
            private: s.kind === "personal",
            pageCount: s.pageCount,
            canEdit: aiWrite !== "none",
            aiWrite,
            url: spaceUrl(ctx, s.slug),
          };
        });
        const describe = (s: (typeof spaces)[number]) =>
          s.private
            ? `- ${s.name}: the person's private notes and your memory, visible only to them (use space "${PRIVATE_SPACE_REF}", ${plural(s.pageCount, "page")})`
            : `- ${s.name} (id: ${s.id}, slug: ${s.slug}, ${plural(s.pageCount, "page")}${s.visibility === "private" ? ", restricted to its members" : ""}${s.aiWrite === "none" ? ", read only" : s.aiWrite === "proposal" ? ", changes need approval" : ""})${s.description ? `: ${s.description}` : ""}`;
        const text = spaces.length
          ? [`${plural(spaces.length, "space")}:`, ...spaces.map(describe)].join("\n")
          : "There are no spaces you can see in this workspace.";
        return { text, structured: { spaces }, metadata: { resultCount: spaces.length } };
      }),
  );

  server.registerTool(
    "list_pages",
    {
      title: "List pages in a space",
      description:
        "Show the page tree of one space: every page with id, title, parent, nesting depth, status, last " +
        "update and URL, in sidebar order. Pass `parent` to list only the pages below that page. Use it to " +
        "browse, to find a page whose title you know, or to pick a parent for create_page." +
        (notes ? ' Use space "private" for the person\'s private notes (memory entries are marked).' : ""),
      inputSchema: z.object({
        space: SpaceRef,
        parent: PageRef.optional().describe("Only list the pages nested below this page (id or URL)."),
      }),
      outputSchema: listPagesOutput,
      annotations: { ...readOnly, idempotentHint: true, title: "List pages in a space" },
    },
    ({ space: spaceRef, parent }) =>
      runTool(
        ctx,
        {
          action: "ai.list_pages",
          access: "read",
          request: {},
          publicRequest: { space: spaceRef, parent: parent ?? null },
        },
        async () => {
          const space = await resolveSpace(ctx, spaceRef);
          const all = await pageTree(ctx.db, ctx.principal, space.id);
          const rootId = parent ? parsePageRef(parent) : null;
          if (rootId && !all.some((p) => p.id === rootId)) throw pageNotFound(parent ?? rootId);

          const children = new Map<string | null, typeof all>();
          for (const p of all) children.set(p.parentId, [...(children.get(p.parentId) ?? []), p]);
          const pages: z.infer<typeof listPagesOutput>["pages"] = [];
          const walk = (parentId: string | null, depth: number) => {
            for (const p of children.get(parentId) ?? []) {
              if (pages.length >= MAX_TREE_PAGES) return;
              pages.push({
                id: p.id,
                title: titleOf(p.title),
                parentId: p.parentId,
                depth,
                status: p.status,
                memory: p.isMemory,
                updatedAt: iso(p.updatedAt),
                url: pageUrl(ctx, p.id),
              });
              walk(p.id, depth + 1);
            }
          };
          walk(rootId, 0);
          const truncated = pages.length >= MAX_TREE_PAGES;
          const isPrivate = space.kind === "personal";
          const name = isPrivate ? "the private notes" : space.name;
          const where = rootId
            ? `below "${titleOf(all.find((p) => p.id === rootId)?.title)}" in ${name}`
            : `in ${name}`;
          const text = pages.length
            ? [
                `${plural(pages.length, "page")} ${where}:`,
                ...pages.map(
                  (p) =>
                    `${"  ".repeat(p.depth)}- ${p.title} (id: ${p.id}${p.memory ? ", memory" : ""}${p.status === "draft" ? ", draft" : ""})`,
                ),
                ...(truncated ? [`List cut after ${MAX_TREE_PAGES} pages; pass parent to narrow it.`] : []),
              ].join("\n")
            : `There are no pages ${where} yet.`;
          return {
            text,
            structured: {
              space: { id: space.id, name: space.name, url: spaceUrl(ctx, space.slug) },
              pages,
              truncated,
            },
            target: { type: "space", id: space.id, label: space.name },
            metadata: { resultCount: pages.length },
            private: isPrivate,
          };
        },
      ),
  );

  server.registerTool(
    "recent_changes",
    {
      title: "Recent changes",
      description:
        "Pages created or edited recently, newest first, with who changed them and when. Use it to catch up " +
        '("what changed in the wiki this week?"), to see what is current before answering about ongoing work, ' +
        "or to find a page someone just wrote. Read a page with fetch.",
      inputSchema: z.object({
        days: z.number().int().min(1).max(365).default(7).describe("How far back to look, in days."),
        ...(notes ? { scope: scopeParam } : {}),
        limit: z.number().int().min(1).max(50).default(20).describe("Maximum number of pages."),
      }),
      outputSchema: changesOutput,
      annotations: { ...readOnly, idempotentHint: true, title: "Recent changes" },
    },
    (args) => {
      const { days, limit } = args;
      const area: SearchArea = notes ? ((args as { scope?: SearchArea }).scope ?? "all") : "wiki";
      return runTool(
        ctx,
        { action: "ai.recent_changes", access: "read", request: { days, scope: area, limit } },
        async () => {
          const since = new Date(Date.now() - days * 86_400_000);
          const rows = await changedSince(ctx.db, ctx.principal, since, limit, area);
          const pages = rows.map((r) => ({
            id: r.id,
            title: titleOf(r.title),
            url: pageUrl(ctx, r.id),
            space: r.spaceName,
            private: r.isPrivate,
            memory: r.isMemory,
            excerpt: r.excerpt,
            updatedAt: iso(r.updatedAt),
            updatedBy: r.updatedByName,
            updatedVia: r.updatedVia,
          }));
          const text = pages.length
            ? [
                `${plural(pages.length, "page")} changed in ${AREA_TEXT[area]} in the last ${plural(days, "day")}:`,
                ...pages.map(
                  (p) =>
                    `- ${p.title} (${areaOf({ isPrivate: p.private, isMemory: p.memory, spaceName: p.space })}, ${when(new Date(p.updatedAt))}${p.updatedBy ? ` by ${p.updatedBy}` : ""}${viaText(p.updatedVia)}, id: ${p.id})${p.excerpt ? `\n  ${oneLine(p.excerpt).slice(0, 160)}` : ""}`,
                ),
              ].join("\n")
            : `Nothing changed in ${AREA_TEXT[area]} in the last ${plural(days, "day")}.`;
          return {
            text,
            structured: { since: iso(since), pages },
            metadata: { resultCount: pages.length },
            private: pages.some((p) => p.private),
          };
        },
      );
    },
  );
}
