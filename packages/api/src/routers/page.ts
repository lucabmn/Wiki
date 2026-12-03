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
import { z } from "zod";
import { authedProcedure, contentWriteProcedure } from "../procedures.ts";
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
  TiptapNodeSchema,
} from "../schemas.ts";

const Id = z.object({ id: IdSchema });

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
    .output(PageRecordSchema.optional())
    .handler(({ context, input: { id, ...rest } }) =>
      movePage(context.db, context.principal, id, rest, context.meta),
    ),

  publish: contentWriteProcedure
    .route({ method: "POST", path: "/pages/{id}/publish", summary: "Publish a draft", tags: ["Pages"] })
    .input(Id)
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
    .handler(({ context, input }) => trashPage(context.db, context.principal, input.id, context.meta)),

  restore: contentWriteProcedure
    .route({
      method: "POST",
      path: "/trash/{id}/restore",
      summary: "Restore a page from the trash",
      tags: ["Trash"],
    })
    .input(Id)
    .handler(({ context, input }) => restorePage(context.db, context.principal, input.id, context.meta)),

  deletePermanently: contentWriteProcedure
    .route({
      method: "DELETE",
      path: "/trash/{id}",
      summary: "Delete a trashed page for good",
      tags: ["Trash"],
    })
    .input(Id)
    .handler(({ context, input }) => deletePage(context.db, context.principal, input.id, context.meta)),

  trashList: authedProcedure
    .route({ method: "GET", path: "/trash", summary: "Pages in the trash", tags: ["Trash"] })
    .output(z.array(PageListItemSchema))
    .handler(({ context }) => listTrash(context.db, context.principal)),

  recentlyUpdated: authedProcedure
    .route({ method: "GET", path: "/recently-updated", summary: "Recently updated pages", tags: ["Pages"] })
    .input(z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) }).optional())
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

  restoreVersion: contentWriteProcedure
    .route({
      method: "POST",
      path: "/pages/{id}/versions/{versionId}/restore",
      summary: "Make a saved version the current content (the current state is kept as a version)",
      tags: ["Pages"],
    })
    .input(Id.extend({ versionId: IdSchema }))
    .output(PageRecordSchema)
    .handler(({ context, input }) =>
      restoreVersion(context.db, context.principal, input.id, input.versionId, context.meta),
    ),
};
