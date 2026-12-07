import { invalid } from "@octavo/core/errors";
import {
  asAiClient,
  countMemoryKinds,
  countMemoryTags,
  forget,
  getMemorySettings,
  listMemories,
  type MemoryKindFilter,
  memoryIndexOf,
  remember,
  setMemoryKind,
  setMemorySettings,
  updateMemory,
} from "@octavo/core/memory";
import { approxTokens } from "@octavo/core/memory-index";
import { MEMORY_KINDS } from "@octavo/core/memory-kinds";
import {
  ERASE_ALL_CONFIRMATION,
  MAX_EXPIRES_IN_DAYS,
  MAX_IMPORT_CHARS,
  MAX_IMPORT_ENTRIES,
  MAX_MEMORY_TAGS,
  MAX_TAG_LENGTH,
  MEMORY_ACCESS_ACTIONS,
  MEMORY_RETENTION_MONTHS,
} from "@octavo/core/memory-options";
import {
  commitMemoryImport,
  eraseAllMemory,
  exportMemory,
  memoryAccessLog,
  memoryVersion,
  previewMemoryImport,
} from "@octavo/core/memory-privacy";
import { createPage, movePage, pageTree } from "@octavo/core/pages";
import { ensurePersonalSpace, getSpace } from "@octavo/core/spaces";
import { AI_MEMORY_DEFAULTS } from "@octavo/db/schema";
import { z } from "zod";
import { privateAccess } from "../private-access.ts";
import { authedProcedure, contentWriteProcedure, sessionProcedure } from "../procedures.ts";
import {
  IdSchema,
  PageRecordSchema,
  PageSummarySchema,
  PageWriteSchema,
  QueryBooleanSchema,
  SpaceSchema,
  TiptapNodeSchema,
} from "../schemas.ts";

const tags = ["Private notes"];

/** What a memory entry is about; see `MEMORY_KIND_INFO` in @octavo/core/memory-kinds for labels. */
const MemoryKindSchema = z.enum(MEMORY_KINDS);
/** A kind, or `untyped` for entries without one. */
const MemoryKindFilterSchema = z.enum([...MEMORY_KINDS, "untyped"]);

/** Tags as given; stored normalised (lower case, de-duplicated, at most `MAX_MEMORY_TAGS`). */
const TagsInputSchema = z.array(z.string().max(100)).max(20);

const MemorySchema = z.object({
  id: z.string(),
  title: z.string(),
  kind: MemoryKindSchema.nullable(),
  firstLine: z.string(),
  excerpt: z.string(),
  /** Approximate model tokens of the content (characters / 4). */
  tokens: z.number(),
  createdAt: z.date(),
  updatedAt: z.date(),
  createdVia: z.string().nullable(),
  updatedVia: z.string().nullable(),
  /** When an AI client last read the entry in full (MCP fetch); index listings and the app do not count. */
  lastReadAt: z.date().nullable(),
  readCount: z.number(),
  /** Readable pages the entry links to with [[…]], at most five, by title. */
  links: z.array(
    z.object({ id: z.string(), title: z.string(), isPrivate: z.boolean(), isMemory: z.boolean() }),
  ),
  /** All readable links of the entry. */
  linkCount: z.number(),
  /** The last AI client that wrote it and when; kept when the person edits it later. */
  aiEditedVia: z.string().nullable(),
  aiEditedAt: z.date().nullable(),
  /** Shown first in the AI index. */
  pinned: z.boolean(),
  /** The person sees it; AI clients do not, anywhere. */
  hiddenFromAi: z.boolean(),
  tags: z.array(z.string()),
  expiresAt: z.date().nullable(),
  /** Past `expiresAt` or the retention period: AI clients no longer see it; it moves to the trash. */
  expired: z.boolean(),
});

const TagCountSchema = z.object({ tag: z.string(), count: z.number() });

const MEMORY_ACCESS_ACTION_KEYS = Object.keys(MEMORY_ACCESS_ACTIONS) as [
  keyof typeof MEMORY_ACCESS_ACTIONS,
  ...(keyof typeof MEMORY_ACCESS_ACTIONS)[],
];

const MemoryKindCountsSchema = z.object(
  Object.fromEntries([...MEMORY_KINDS, "untyped"].map((k) => [k, z.number()])) as Record<
    MemoryKindFilter,
    z.ZodNumber
  >,
);

const SimilarMemorySchema = z.object({ id: z.string(), title: z.string() });

const MemorySettingsSchema = z.object({
  /** Whether memory is on for the person: their choice, or the workspace default while undecided. */
  aiMemoryEnabled: z.boolean(),
  /** Set by workspace admins; when off, AI clients cannot write memory whatever the personal switch says. */
  workspaceAiMemoryEnabled: z.boolean(),
  /** The person's own choice; `undecided` until they turn memory on or off (show the opt-in then). */
  choice: z.enum(["undecided", "on", "off"]),
  /** What applies while undecided, set by admins: `ask` (off) or `on`. */
  workspaceDefault: z.enum(AI_MEMORY_DEFAULTS),
  /** Delete entries neither changed nor read by AI for this many months; null: never. */
  retentionMonths: z.number().nullable(),
  /** The workspace cap (applies to pinned entries too); null: none. */
  workspaceRetentionMaxMonths: z.number().nullable(),
  /** The smaller of both; null when neither is set. */
  effectiveRetentionMonths: z.number().nullable(),
  /** Inbox notices when an AI client stores or changes memory. */
  notices: z.boolean(),
});

const DateInputSchema = z.coerce.date();

/**
 * The caller's private space: notes and AI memory that only they can see. Requires a browser session or a
 * credential with the `notes` scope; for everyone else the private space does not exist.
 */
export const notesRouter = {
  space: authedProcedure
    .route({
      method: "GET",
      path: "/notes/space",
      summary: "Your private space (created on first use)",
      tags,
    })
    .output(SpaceSchema)
    .handler(({ context }) => ensurePersonalSpace(context.db, context.principal)),

  tree: authedProcedure
    .route({ method: "GET", path: "/notes/pages", summary: "Page tree of your private space", tags })
    .input(z.object({ memories: QueryBooleanSchema.default(true) }).optional())
    .use(
      privateAccess({
        action: "ai.list_pages",
        target: () => ({ always: true }),
        metadata: (_input, output) => ({ resultCount: Array.isArray(output) ? output.length : 0 }),
      }),
    )
    .output(z.array(PageSummarySchema))
    .handler(async ({ context, input }) => {
      const personal = await ensurePersonalSpace(context.db, context.principal);
      return pageTree(context.db, context.principal, personal.id, { memories: input?.memories ?? true });
    }),

  create: contentWriteProcedure
    .route({ method: "POST", path: "/notes", summary: "Create a private note", tags })
    .input(
      z
        .object({
          title: z.string().max(200).optional(),
          markdown: z.string().max(500_000).optional(),
          content: TiptapNodeSchema.optional(),
          parentId: IdSchema.nullable().optional(),
          afterId: IdSchema.nullable().optional(),
        })
        .optional(),
    )
    .use(privateAccess({ action: "ai.page_create", target: () => ({ always: true }) }))
    .output(PageWriteSchema)
    .handler(async ({ context, input }) => {
      const personal = await ensurePersonalSpace(context.db, context.principal);
      return createPage(context.db, context.principal, { ...input, spaceId: personal.id }, context.meta);
    }),

  publish: contentWriteProcedure
    .route({
      method: "POST",
      path: "/notes/{id}/publish",
      summary: "Move a private note (with its sub-pages) into a shared space",
      description:
        "The pages become ordinary wiki pages: they are no longer memory, their private version history and " +
        "comments are deleted, and search re-indexes them. Shared pages can never be moved into a private space.",
      tags,
    })
    .input(
      z.object({
        id: IdSchema,
        spaceId: IdSchema,
        parentId: IdSchema.nullable().default(null),
        afterId: IdSchema.nullable().optional(),
      }),
    )
    .use(privateAccess({ action: "ai.page_update", target: (input) => ({ page: input.id }) }))
    .output(PageRecordSchema.optional())
    .handler(async ({ context, input: { id, ...target } }) => {
      const destination = await getSpace(context.db, context.principal, { id: target.spaceId });
      if (destination.kind === "personal")
        throw invalid("page.publish_needs_shared_space", "Choose a shared space to publish to.");
      return movePage(context.db, context.principal, id, target, context.meta);
    }),

  memories: authedProcedure
    .route({
      method: "GET",
      path: "/memories",
      summary: "Your AI memory entries",
      description:
        "`q` filters by words in title or content; `via` by the client that last wrote it; `kind` by kind " +
        "(`untyped`: entries without one); `tag`, `pinned`, `hidden` (from AI), `since`/`until` (last update). " +
        "`kinds` counts the entries per kind under the other filters (not `kind`), `tags` the tags in use " +
        "under the other filters (not `tag`), for filter chips. Unlike AI clients, you also see entries hidden " +
        "from AI and expired ones (`expired`).",
      tags,
    })
    .input(
      z
        .object({
          q: z.string().trim().max(200).optional(),
          sort: z.enum(["updated", "created", "title"]).default("updated"),
          via: z.string().trim().max(100).optional(),
          kind: MemoryKindFilterSchema.optional(),
          tag: z.string().trim().max(100).optional(),
          pinned: QueryBooleanSchema.optional(),
          hidden: QueryBooleanSchema.optional(),
          since: DateInputSchema.optional(),
          until: DateInputSchema.optional(),
          limit: z.coerce.number().int().min(1).max(200).default(50),
          offset: z.coerce.number().int().min(0).default(0),
        })
        .optional(),
    )
    .use(
      privateAccess({
        action: "ai.recall",
        target: () => ({ always: true }),
        metadata: (input, output) => ({
          withQuery: Boolean(input.q),
          resultCount: (output as { items: unknown[] }).items.length,
        }),
      }),
    )
    .output(
      z.object({
        items: z.array(MemorySchema),
        total: z.number(),
        kinds: MemoryKindCountsSchema,
        tags: z.array(TagCountSchema),
      }),
    )
    .handler(async ({ context, input = {} }) => {
      const { kind, tag, q, via, pinned, hidden, since, until } = input;
      const shared = { q, via, pinned, hidden, since, until };
      const [list, kinds, tags] = await Promise.all([
        listMemories(context.db, context.principal, input),
        countMemoryKinds(context.db, context.principal, { ...shared, tag }),
        countMemoryTags(context.db, context.principal, { ...shared, kind }),
      ]);
      return { ...list, kinds, tags };
    }),

  memoryIndex: authedProcedure
    .route({
      method: "GET",
      path: "/memories/index",
      summary: "The memory index exactly as AI clients see it",
      description:
        "The text `recall` without a query returns to an AI client: pinned entries first, the latest handoff " +
        "of the last 14 days on top, the tags in use; entries hidden from AI or expired left out. `tokens` is " +
        "the approximate size of that text itself; `total` the number of entries the AI sees (the index shows " +
        "the most recent 100). While AI memory is off for the person (`memoryEnabled` false) AI clients see no " +
        "entries at all and `text` says why.",
      tags,
    })
    .input(
      z
        .object({ kind: MemoryKindFilterSchema.optional(), tag: z.string().trim().max(100).optional() })
        .optional(),
    )
    .use(
      privateAccess({
        action: "ai.recall",
        target: () => ({ always: true }),
        metadata: (_input, output) => ({
          withQuery: false,
          resultCount: (output as { total: number }).total,
        }),
      }),
    )
    .output(
      z.object({
        text: z.string(),
        total: z.number(),
        tokens: z.number(),
        /** The handoff shown on top, if any. */
        handoffId: z.string().nullable(),
        tags: z.array(TagCountSchema),
        /** False while AI memory is off for the person: AI clients then see no entries, only `text` saying why. */
        memoryEnabled: z.boolean(),
      }),
    )
    .handler(async ({ context, input }) => {
      // The person previews what AI clients see: hidden and expired entries left out, nothing while off.
      const viewer = context.principal.via === "session" ? asAiClient(context.principal) : context.principal;
      const index = await memoryIndexOf(context.db, viewer, { kind: input?.kind, tag: input?.tag });
      return {
        text: index.text,
        total: index.total,
        tokens: approxTokens(index.text),
        handoffId: index.handoff?.id ?? null,
        tags: index.tags,
        memoryEnabled: index.memoryEnabled,
      };
    }),

  setMemoryKind: sessionProcedure
    .route({
      method: "PATCH",
      path: "/memories/{id}/kind",
      summary: "Set or clear the kind of one of your memories",
      description:
        "Not a content change: no new version, `updatedAt` stays. Like other changes in your private space it " +
        "is not written to the audit log that admins read.",
      tags,
    })
    .input(z.object({ id: IdSchema, kind: MemoryKindSchema.nullable() }))
    .output(z.object({ id: z.string(), kind: MemoryKindSchema.nullable() }))
    .handler(({ context, input }) => setMemoryKind(context.db, context.principal, input.id, input.kind)),

  updateMemory: sessionProcedure
    .route({
      method: "PATCH",
      path: "/memories/{id}",
      summary: "Kind, pin, hide from AI, tags or expiry of one of your memories",
      description:
        "Only from the app. Fields left out stay. `hiddenFromAi`: AI clients can no longer find, read or change " +
        'the entry (they get "not found", as for a missing page). `tags` replaces the tags (lower case, at most ' +
        `${MAX_MEMORY_TAGS}, ${MAX_TAG_LENGTH} characters each). Not a content change: no new version, \`updatedAt\` ` +
        "stays; not in the audit log that admins read.",
      tags,
    })
    .input(
      z.object({
        id: IdSchema,
        kind: MemoryKindSchema.nullable().optional(),
        pinned: z.boolean().optional(),
        hiddenFromAi: z.boolean().optional(),
        tags: TagsInputSchema.optional(),
        /** null: never expires. */
        expiresAt: DateInputSchema.nullable().optional(),
      }),
    )
    .output(
      z.object({
        id: z.string(),
        kind: MemoryKindSchema.nullable(),
        pinned: z.boolean(),
        hiddenFromAi: z.boolean(),
        tags: z.array(z.string()),
        expiresAt: z.date().nullable(),
      }),
    )
    .handler(({ context, input: { id, ...changes } }) =>
      updateMemory(context.db, context.principal, id, changes),
    ),

  remember: contentWriteProcedure
    .route({
      method: "POST",
      path: "/memories",
      summary: "Store a memory, or update one by id",
      description:
        "Without `id`, a memory with the same title is extended instead of duplicated. Secrets in title and " +
        "content are replaced with [redacted] before storing (`redacted` counts them); `<private>` blocks are " +
        "dropped. `similar`: for new entries, existing memories probably about the same topic. Without `kind`, " +
        "an updated entry keeps its kind. `tags`: a new entry gets them, an update by id replaces them, a merge " +
        "adds them. `expiresInDays`: hidden from AI after that many days, then trashed (null clears; a new " +
        "handoff gets 90 days). For AI clients this needs the `notes` scope and AI memory turned on for the " +
        "workspace and the person.",
      tags,
    })
    .input(
      z.object({
        title: z.string().trim().min(1).max(200),
        markdown: z.string().max(100_000),
        id: IdSchema.optional(),
        kind: MemoryKindSchema.optional(),
        tags: TagsInputSchema.optional(),
        expiresInDays: z.number().int().min(1).max(MAX_EXPIRES_IN_DAYS).nullable().optional(),
      }),
    )
    .use(
      privateAccess({
        action: "ai.remember",
        target: () => ({ always: true }),
        metadata: (input, output) => ({
          update: Boolean(input.id),
          outcome_kind: (output as { outcome: string }).outcome,
        }),
      }),
    )
    .output(
      z.object({
        outcome: z.enum(["created", "updated", "merged"]),
        page: PageWriteSchema.extend({
          memoryKind: MemoryKindSchema.nullable(),
          memoryTags: z.array(z.string()),
          expiresAt: z.date().nullable(),
        }),
        redacted: z.number(),
        similar: z.array(SimilarMemorySchema),
      }),
    )
    .handler(async ({ context, input }) => {
      const result = await remember(context.db, context.principal, input, context.meta);
      return {
        outcome: result.outcome,
        page: result.page,
        redacted: result.redacted,
        similar: result.similar,
      };
    }),

  forget: contentWriteProcedure
    .route({
      method: "DELETE",
      path: "/memories/{id}",
      summary: "Move a memory to the trash",
      tags,
    })
    .input(z.object({ id: IdSchema }))
    .use(privateAccess({ action: "ai.forget", target: () => ({ always: true }) }))
    .output(z.object({ ok: z.literal(true) }))
    .handler(async ({ context, input }) => {
      await forget(context.db, context.principal, input.id, context.meta);
      return { ok: true as const };
    }),

  settings: authedProcedure
    .route({ method: "GET", path: "/me/memory", summary: "Your AI memory settings", tags })
    .output(MemorySettingsSchema)
    .handler(({ context }) => getMemorySettings(context.db, context.principal)),

  updateSettings: sessionProcedure
    .route({
      method: "PATCH",
      path: "/me/memory",
      summary: "Your AI memory settings",
      description:
        "`aiMemoryEnabled` turns memory on or off for yourself (after that you are no longer undecided). " +
        `\`retentionMonths\`: one of ${MEMORY_RETENTION_MONTHS.join(", ")}, or null for no limit; entries neither changed ` +
        "nor read by AI for that long are deleted (pinned ones only by the workspace cap). `notices`: Inbox " +
        "notices when an AI client stores or changes memory. Fields left out stay.",
      tags,
    })
    .input(
      z.object({
        aiMemoryEnabled: z.boolean().optional(),
        retentionMonths: z.number().int().positive().nullable().optional(),
        notices: z.boolean().optional(),
      }),
    )
    .output(MemorySettingsSchema)
    .handler(({ context, input }) => setMemorySettings(context.db, context.principal, input, context.meta)),

  memoryVersion: sessionProcedure
    .route({
      method: "GET",
      path: "/memories/version",
      summary: "A cheap fingerprint of your memory, for live updates",
      description:
        "One indexed query. Poll it while the memory screen is visible and refetch the list when `version` " +
        "changes: on every create, edit, kind/pin/tag change, AI read, trash, restore and delete.",
      tags,
    })
    .output(
      z.object({
        version: z.string(),
        count: z.number(),
        trashed: z.number(),
        changedAt: z.date().nullable(),
        latestId: z.string().nullable(),
      }),
    )
    .handler(({ context }) => memoryVersion(context.db, context.principal)),

  exportMemory: sessionProcedure
    .route({
      method: "POST",
      path: "/memories/export",
      summary: "Export everything AI remembered about you (JSON or Markdown)",
      description:
        "Every entry with all fields, links and earlier versions; entries in the trash marked `inTrash`. " +
        "Large exports come in parts of about 3 MB, each a complete document: request `part` 2 to `parts`.",
      tags,
    })
    .input(
      z
        .object({
          format: z.enum(["json", "markdown"]).default("json"),
          part: z.number().int().min(1).default(1),
        })
        .optional(),
    )
    .output(
      z.object({
        format: z.enum(["json", "markdown"]),
        filename: z.string(),
        mimeType: z.string(),
        content: z.string(),
        part: z.number(),
        parts: z.number(),
        entries: z.number(),
        totalEntries: z.number(),
      }),
    )
    .handler(({ context, input }) => exportMemory(context.db, context.principal, input)),

  eraseAllMemory: sessionProcedure
    .route({
      method: "POST",
      path: "/memories/erase",
      summary: "Erase all your AI memory for good",
      description:
        "Every memory entry, also in the trash, with versions, links, search index and files. Cannot be undone. " +
        `\`confirm\` must be "${ERASE_ALL_CONFIRMATION}". Private notes that are not memory stay.`,
      tags,
    })
    .input(z.object({ confirm: z.string().max(100) }))
    .output(z.object({ deleted: z.number(), keptNotes: z.number() }))
    .handler(({ context, input }) => eraseAllMemory(context.db, context.principal, input, context.meta)),

  memoryAccessLog: sessionProcedure
    .route({
      method: "GET",
      path: "/memories/access-log",
      summary: "What AI clients did with your memory and private notes",
      description:
        "Newest first: time, client, action and counts, never query text. Only your own credentials; admins " +
        "cannot read anyone's. Pass `nextCursor` as `cursor` for older entries.",
      tags,
    })
    .input(
      z
        .object({
          limit: z.coerce.number().int().min(1).max(200).default(50),
          cursor: z.string().max(200).optional(),
        })
        .optional(),
    )
    .output(
      z.object({
        items: z.array(
          z.object({
            id: z.string(),
            at: z.date(),
            /** null: your own action in the app (import, erase). */
            client: z.string().nullable(),
            action: z.enum([...MEMORY_ACCESS_ACTION_KEYS, "erase_all"]),
            count: z.number().nullable(),
            /** `ok`, or why the call failed (`memory_undecided`, `not_found`, …). */
            outcome: z.string(),
          }),
        ),
        nextCursor: z.string().nullable(),
      }),
    )
    .handler(({ context, input }) => memoryAccessLog(context.db, context.principal, input)),

  previewImport: sessionProcedure
    .route({
      method: "POST",
      path: "/memories/import/preview",
      summary: "Parse memory from another assistant, without storing anything",
      description:
        "Accepts ChatGPT saved memories, Claude's memory export, a Markdown list, or JSON (strings, or objects " +
        `with title and content). Secrets are already removed from the candidates. At most ${MAX_IMPORT_ENTRIES} ` +
        "candidates.",
      tags,
    })
    .input(z.object({ text: z.string().max(MAX_IMPORT_CHARS) }))
    .output(
      z.object({
        format: z.enum(["json", "list", "paragraphs", "lines"]),
        candidates: z.array(
          z.object({
            index: z.number(),
            title: z.string(),
            content: z.string(),
            kind: MemoryKindSchema.nullable(),
            tags: z.array(z.string()),
            section: z.string().nullable(),
            redacted: z.number(),
            empty: z.boolean(),
            tooLong: z.boolean(),
            duplicate: z
              .object({ id: z.string(), title: z.string(), match: z.enum(["title", "content", "similar"]) })
              .nullable(),
            duplicateOfIndex: z.number().nullable(),
          }),
        ),
        total: z.number(),
        truncated: z.boolean(),
      }),
    )
    .handler(({ context, input }) => previewMemoryImport(context.db, context.principal, input)),

  commitImport: sessionProcedure
    .route({
      method: "POST",
      path: "/memories/import",
      summary: "Store the chosen import candidates as memory",
      description:
        `At most ${MAX_IMPORT_ENTRIES} entries per request; secrets removed again; \`createdVia\` is "Import". ` +
        "No Inbox notice.",
      tags,
    })
    .input(
      z.object({
        entries: z
          .array(
            z.object({
              title: z.string().max(200).optional(),
              content: z.string().max(MAX_IMPORT_CHARS),
              kind: MemoryKindSchema.nullable().optional(),
              tags: TagsInputSchema.optional(),
            }),
          )
          .min(1)
          .max(MAX_IMPORT_ENTRIES),
      }),
    )
    .output(
      z.object({
        created: z.array(z.object({ id: z.string(), title: z.string() })),
        skipped: z.array(z.object({ index: z.number(), reason: z.literal("empty") })),
        redacted: z.number(),
      }),
    )
    .handler(({ context, input }) => commitMemoryImport(context.db, context.principal, input, context.meta)),
};
