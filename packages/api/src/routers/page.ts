import { EDIT_MODES } from "@octavo/core/page-edit";
import {
  changedSince,
  createPage,
  deletePage,
  editPage,
  getPage,
  getVersion,
  listVersions,
  listTrash,
  movePage,
  pageLinks,
  pageTree,
  publishPage,
  recentlyUpdated,
  recordView,
  restorePage,
  restoreVersion,
  setFavorite,
  trashPage,
  updatePage,
} from "@octavo/core/pages";
import { duplicatePage, MAX_DUPLICATE_PAGES } from "@octavo/core/duplicate";
import { defaultStorage } from "@octavo/core/files/copy";
import {
  getPageRestrictions,
  MAX_RESTRICTION_SUBJECTS,
  setPageRestrictions,
} from "@octavo/core/restrictions";
import { z } from "zod";
import { countPrivate, privateAccess } from "../private-access.ts";
import { authedProcedure, contentWriteProcedure, sessionProcedure } from "../procedures.ts";
import {
  IdSchema,
  PageLinksSchema,
  PageListItemSchema,
  PageRecordSchema,
  PageSchema,
  PageSummarySchema,
  PageWriteSchema,
  QueryBooleanSchema,
  SearchAreaSchema,
  SubjectRefSchema,
  SubjectSchema,
  TiptapNodeSchema,
} from "../schemas.ts";

const Id = z.object({ id: IdSchema });

const RestrictionListsSchema = z.object({ view: z.array(SubjectSchema), edit: z.array(SubjectSchema) });
const PageRestrictionsSchema = RestrictionListsSchema.extend({
  pageId: z.string(),
  /** Restrictions of pages above, root first; they apply to this page too. */
  inherited: z.array(RestrictionListsSchema.extend({ pageId: z.string(), title: z.string() })),
  canChange: z.boolean(),
});

export const pageRouter = {
  tree: authedProcedure
    .route({
      method: "GET",
      path: "/spaces/{spaceId}/pages",
      summary: "All pages of a space (flat, ordered)",
      tags: ["Pages"],
    })
    .input(
      z.object({
        spaceId: IdSchema,
        /** `false` leaves out AI memory entries (private space). */
        memories: QueryBooleanSchema.optional(),
      }),
    )
    .use(
      privateAccess({
        action: "ai.list_pages",
        target: (input) => ({ space: input.spaceId }),
        metadata: (_input, output) => ({ resultCount: Array.isArray(output) ? output.length : 0 }),
      }),
    )
    .output(z.array(PageSummarySchema))
    .handler(({ context, input }) =>
      pageTree(context.db, context.principal, input.spaceId, {
        ...(input.memories !== undefined ? { memories: input.memories } : {}),
      }),
    ),

  get: authedProcedure
    .route({
      method: "GET",
      path: "/pages/{id}",
      summary: "A page with content, breadcrumb and Markdown",
      tags: ["Pages"],
    })
    .input(Id)
    .use(
      privateAccess({
        action: "ai.fetch",
        target: (input) => ({ page: input.id }),
        metadata: () => ({ privateCount: 1 }),
      }),
    )
    .output(PageSchema)
    .handler(({ context, input }) => getPage(context.db, context.principal, input.id)),

  create: contentWriteProcedure
    .route({
      method: "POST",
      path: "/pages",
      summary: "Create a page from Tiptap JSON or Markdown",
      tags: ["Pages"],
    })
    .input(
      z.object({
        spaceId: IdSchema,
        parentId: IdSchema.nullable().optional(),
        title: z.string().max(200).optional(),
        icon: z.string().max(16).nullable().optional(),
        content: TiptapNodeSchema.optional(),
        markdown: z.string().max(500_000).optional(),
        afterId: IdSchema.nullable().optional(),
        status: z.enum(["draft", "published"]).optional(),
      }),
    )
    .use(privateAccess({ action: "ai.page_create", target: (input) => ({ space: input.spaceId }) }))
    .output(PageWriteSchema)
    .handler(({ context, input }) => createPage(context.db, context.principal, input, context.meta)),

  update: contentWriteProcedure
    .route({
      method: "PATCH",
      path: "/pages/{id}",
      summary: "Save a page (optimistic: send the version you edited)",
      tags: ["Pages"],
    })
    .input(
      Id.extend({
        version: z.number().int().positive(),
        title: z.string().max(200).optional(),
        icon: z.string().max(16).nullable().optional(),
        content: TiptapNodeSchema.optional(),
        markdown: z.string().max(500_000).optional(),
      }),
    )
    .use(privateAccess({ action: "ai.page_update", target: (input) => ({ page: input.id }) }))
    .output(PageWriteSchema)
    .handler(({ context, input: { id, ...rest } }) =>
      updatePage(context.db, context.principal, id, rest, context.meta),
    ),

  edit: contentWriteProcedure
    .route({
      method: "POST",
      path: "/pages/{id}/edit",
      summary: "Edit a page with Markdown: append, prepend, replace, or one section by its heading",
      description:
        "Blocks outside the edited range keep their exact stored structure. Section modes need `section`, " +
        'the heading text or a path such as "Setup > macOS". `[[Page title]]` becomes a link when it matches a page you can read.',
      tags: ["Pages"],
    })
    .input(
      Id.extend({
        mode: z.enum(EDIT_MODES),
        markdown: z.string().max(500_000),
        section: z.string().trim().min(1).max(300).optional(),
        title: z.string().trim().min(1).max(200).optional(),
        version: z.number().int().positive().optional(),
      }),
    )
    .use(privateAccess({ action: "ai.page_update", target: (input) => ({ page: input.id }) }))
    .output(PageWriteSchema)
    .handler(async ({ context, input: { id, ...rest } }) => {
      const { space: _, ...page } = await editPage(context.db, context.principal, id, rest, context.meta);
      return page;
    }),

  links: authedProcedure
    .route({
      method: "GET",
      path: "/pages/{id}/links",
      summary: "Pages this page links to, and pages linking here (only pages you can read)",
      tags: ["Pages"],
    })
    .input(Id)
    .use(
      privateAccess({
        action: "ai.fetch",
        target: (input) => ({ page: input.id }),
        metadata: () => ({ privateCount: 1 }),
      }),
    )
    .output(PageLinksSchema)
    .handler(({ context, input }) => pageLinks(context.db, context.principal, input.id)),

  changes: authedProcedure
    .route({
      method: "GET",
      path: "/changes",
      summary: "Pages changed since a time, newest first",
      tags: ["Pages"],
    })
    .input(
      z.object({
        since: z.coerce.date(),
        scope: SearchAreaSchema.default("all"),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      }),
    )
    .use(
      privateAccess({
        action: "ai.recent_changes",
        privateCount: countPrivate,
        metadata: (_input, output) => ({ resultCount: Array.isArray(output) ? output.length : 0 }),
      }),
    )
    .output(z.array(PageListItemSchema))
    .handler(({ context, input }) =>
      changedSince(context.db, context.principal, input.since, input.limit, input.scope),
    ),

  move: contentWriteProcedure
    .route({ method: "POST", path: "/pages/{id}/move", summary: "Move or reorder a page", tags: ["Pages"] })
    .input(
      Id.extend({
        spaceId: IdSchema.optional(),
        parentId: IdSchema.nullable(),
        afterId: IdSchema.nullable().optional(),
        beforeId: IdSchema.nullable().optional(),
      }),
    )
    .use(privateAccess({ action: "ai.page_update", target: (input) => ({ page: input.id }) }))
    .output(PageRecordSchema.optional())
    .handler(({ context, input: { id, ...rest } }) =>
      movePage(context.db, context.principal, id, rest, context.meta),
    ),

  duplicate: contentWriteProcedure
    .route({
      method: "POST",
      path: "/pages/{id}/duplicate",
      summary: "Copy a page right behind the original",
      description:
        "Copies title, icon, content, files and restrictions; with `withSubpages` also the subpages you can " +
        `read (at most ${MAX_DUPLICATE_PAGES} pages). Nobody is notified.`,
      tags: ["Pages"],
    })
    .input(Id.extend({ title: z.string().max(200).optional(), withSubpages: z.boolean().optional() }))
    .use(privateAccess({ action: "ai.page_create", target: (input) => ({ page: input.id }) }))
    .output(z.object({ page: PageWriteSchema, count: z.number().int() }))
    .handler(({ context, input: { id, ...rest } }) =>
      duplicatePage(context.db, defaultStorage(), context.principal, id, rest, context.meta),
    ),

  publish: contentWriteProcedure
    .route({ method: "POST", path: "/pages/{id}/publish", summary: "Publish a draft", tags: ["Pages"] })
    .input(Id)
    .use(privateAccess({ action: "ai.page_update", target: (input) => ({ page: input.id }) }))
    .output(PageRecordSchema.optional())
    .handler(({ context, input }) => publishPage(context.db, context.principal, input.id, context.meta)),

  trash: contentWriteProcedure
    .route({
      method: "DELETE",
      path: "/pages/{id}",
      summary: "Move a page and its children to the trash",
      tags: ["Pages"],
    })
    .input(Id)
    .use(privateAccess({ action: "ai.page_update", target: (input) => ({ page: input.id }) }))
    .handler(({ context, input }) => trashPage(context.db, context.principal, input.id, context.meta)),

  restore: contentWriteProcedure
    .route({
      method: "POST",
      path: "/trash/{id}/restore",
      summary: "Restore a page from the trash",
      tags: ["Trash"],
    })
    .input(Id)
    .use(privateAccess({ action: "ai.page_update", target: (input) => ({ page: input.id }) }))
    .handler(({ context, input }) => restorePage(context.db, context.principal, input.id, context.meta)),

  deletePermanently: contentWriteProcedure
    .route({
      method: "DELETE",
      path: "/trash/{id}",
      summary: "Delete a trashed page for good",
      tags: ["Trash"],
    })
    .input(Id)
    .use(privateAccess({ action: "ai.page_update", target: (input) => ({ page: input.id }) }))
    .handler(({ context, input }) => deletePage(context.db, context.principal, input.id, context.meta)),

  trashList: authedProcedure
    .route({ method: "GET", path: "/trash", summary: "Pages in the trash", tags: ["Trash"] })
    .use(
      privateAccess({
        action: "ai.list_pages",
        privateCount: countPrivate,
        metadata: (_input, output) => ({ resultCount: Array.isArray(output) ? output.length : 0 }),
      }),
    )
    .output(z.array(PageListItemSchema))
    .handler(({ context }) => listTrash(context.db, context.principal)),

  recentlyUpdated: authedProcedure
    .route({ method: "GET", path: "/recently-updated", summary: "Recently updated pages", tags: ["Pages"] })
    .input(z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) }).optional())
    .use(
      privateAccess({
        action: "ai.list_pages",
        privateCount: countPrivate,
        metadata: (_input, output) => ({ resultCount: Array.isArray(output) ? output.length : 0 }),
      }),
    )
    .output(z.array(PageListItemSchema))
    .handler(({ context, input }) => recentlyUpdated(context.db, context.principal, input?.limit)),

  recordView: authedProcedure
    .route({
      method: "POST",
      path: "/pages/{id}/view",
      summary: "Record that you opened a page",
      tags: ["Pages"],
    })
    .input(Id)
    .handler(({ context, input }) => recordView(context.db, context.principal, input.id)),

  setFavorite: authedProcedure
    .route({
      method: "PUT",
      path: "/pages/{id}/favorite",
      summary: "Add or remove a favourite",
      tags: ["Pages"],
    })
    .input(Id.extend({ on: z.boolean() }))
    .handler(({ context, input }) => setFavorite(context.db, context.principal, input.id, input.on)),

  versions: authedProcedure
    .route({
      method: "GET",
      path: "/pages/{id}/versions",
      summary: "Saved versions of a page",
      tags: ["Pages"],
    })
    .input(Id)
    .use(
      privateAccess({
        action: "ai.fetch",
        target: (input) => ({ page: input.id }),
        metadata: () => ({ privateCount: 1 }),
      }),
    )
    .output(
      z.array(
        z.object({
          id: z.string(),
          version: z.number().int(),
          title: z.string(),
          createdAt: z.date(),
          /** The client that wrote this state, e.g. "Claude"; null when written in the app. */
          via: z.string().nullable(),
          author: z.object({ id: z.string(), name: z.string(), image: z.string().nullable() }).nullable(),
        }),
      ),
    )
    .handler(({ context, input }) => listVersions(context.db, context.principal, input.id)),

  version: authedProcedure
    .route({
      method: "GET",
      path: "/pages/{id}/versions/{versionId}",
      summary: "One saved version with its content",
      tags: ["Pages"],
    })
    .input(Id.extend({ versionId: IdSchema }))
    .use(
      privateAccess({
        action: "ai.fetch",
        target: (input) => ({ page: input.id }),
        metadata: () => ({ privateCount: 1 }),
      }),
    )
    .output(
      z.object({
        id: z.string(),
        version: z.number().int(),
        title: z.string(),
        content: TiptapNodeSchema,
        via: z.string().nullable(),
        createdAt: z.date(),
      }),
    )
    .handler(({ context, input }) => getVersion(context.db, context.principal, input.id, input.versionId)),

  restrictions: authedProcedure
    .route({
      method: "GET",
      path: "/pages/{id}/restrictions",
      summary: "Who may view and edit a page (its own and inherited restrictions)",
      tags: ["Pages"],
    })
    .input(Id)
    .output(PageRestrictionsSchema)
    .handler(({ context, input }) => getPageRestrictions(context.db, context.principal, input.id)),

  setRestrictions: sessionProcedure
    .route({
      method: "PUT",
      path: "/pages/{id}/restrictions",
      summary: "Replace a page's view and edit restrictions (empty list = no restriction)",
      description:
        "Restrictions apply to the page and all its subpages and only narrow what the space allows. You are " +
        "added to a non-empty list automatically unless you are on it already (directly or through a group).",
      tags: ["Pages"],
    })
    .input(
      Id.extend({
        view: z.array(SubjectRefSchema).max(MAX_RESTRICTION_SUBJECTS),
        edit: z.array(SubjectRefSchema).max(MAX_RESTRICTION_SUBJECTS),
      }),
    )
    .output(PageRestrictionsSchema)
    .handler(({ context, input: { id, ...lists } }) =>
      setPageRestrictions(context.db, context.principal, id, lists, context.meta),
    ),

  restoreVersion: contentWriteProcedure
    .route({
      method: "POST",
      path: "/pages/{id}/versions/{versionId}/restore",
      summary: "Make a saved version the current content (the current state is kept as a version)",
      tags: ["Pages"],
    })
    .input(Id.extend({ versionId: IdSchema }))
    .use(privateAccess({ action: "ai.page_update", target: (input) => ({ page: input.id }) }))
    .output(PageRecordSchema)
    .handler(({ context, input }) =>
      restoreVersion(context.db, context.principal, input.id, input.versionId, context.meta),
    ),
};
