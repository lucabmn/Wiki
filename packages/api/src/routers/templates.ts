import { defaultStorage } from "@octavo/core/files/copy";
import {
  createPageFromTemplate,
  createTemplate,
  deleteTemplate,
  getTemplate,
  listTemplates,
  renameTemplate,
  TEMPLATE_NAME_MAX,
  templateContentForPage,
} from "@octavo/core/templates";
import { z } from "zod";
import { privateAccess } from "../private-access.ts";
import { authedProcedure, contentWriteProcedure, sessionProcedure, writeProcedure } from "../procedures.ts";
import { IdSchema, PageWriteSchema, SpaceColorSchema, TiptapNodeSchema } from "../schemas.ts";

const tags = ["Templates"];
const Id = z.object({ id: IdSchema });
const NameSchema = z.string().trim().min(1).max(TEMPLATE_NAME_MAX);

const TemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  icon: z.string().nullable(),
  /** The space it is offered in; null: everywhere. */
  space: z.object({ id: z.string(), name: z.string(), icon: z.string(), color: SpaceColorSchema }).nullable(),
  createdByName: z.string().nullable(),
  updatedAt: z.date(),
  canManage: z.boolean(),
});

export const templatesRouter = {
  list: authedProcedure
    .route({
      method: "GET",
      path: "/templates",
      summary: "Page templates you can use, by name",
      description: "With `spaceId`: the templates offered in that space, including those offered everywhere.",
      tags,
    })
    .input(z.object({ spaceId: IdSchema.optional() }).optional())
    .output(z.array(TemplateSchema))
    .handler(({ context, input }) =>
      listTemplates(context.db, context.principal, input?.spaceId ? { spaceId: input.spaceId } : {}),
    ),

  get: authedProcedure
    .route({ method: "GET", path: "/templates/{id}", summary: "A template with its content", tags })
    .input(Id)
    .output(TemplateSchema.extend({ content: TiptapNodeSchema }))
    .handler(({ context, input }) => getTemplate(context.db, context.principal, input.id)),

  create: writeProcedure
    .route({
      method: "POST",
      path: "/templates",
      summary: "Save a page as a template",
      description:
        "For one space you need edit rights there; `spaceId: null` offers it everywhere and is for workspace " +
        "admins in the browser. Ticked checkboxes, people and dates are cleared; files are copied.",
      tags,
    })
    .input(z.object({ pageId: IdSchema, name: NameSchema, spaceId: IdSchema.nullable() }))
    .output(TemplateSchema)
    .handler(({ context, input }) =>
      createTemplate(context.db, defaultStorage(), context.principal, input, context.meta),
    ),

  rename: writeProcedure
    .route({ method: "PATCH", path: "/templates/{id}", summary: "Rename a template", tags })
    .input(Id.extend({ name: NameSchema }))
    .output(TemplateSchema)
    .handler(({ context, input: { id, name } }) =>
      renameTemplate(context.db, context.principal, id, { name }, context.meta),
    ),

  delete: writeProcedure
    .route({ method: "DELETE", path: "/templates/{id}", summary: "Delete a template", tags })
    .input(Id)
    .output(z.object({ ok: z.literal(true) }))
    .handler(async ({ context, input }) => {
      await deleteTemplate(context.db, context.principal, input.id, context.meta);
      return { ok: true as const };
    }),

  createPage: contentWriteProcedure
    .route({
      method: "POST",
      path: "/templates/{id}/pages",
      summary: "Create a page from a template",
      tags,
    })
    .input(
      Id.extend({
        spaceId: IdSchema,
        parentId: IdSchema.nullable().optional(),
        afterId: IdSchema.nullable().optional(),
        /** Default: the template's name. */
        title: z.string().max(200).optional(),
      }),
    )
    .use(privateAccess({ action: "ai.page_create", target: (input) => ({ space: input.spaceId }) }))
    .output(PageWriteSchema)
    .handler(({ context, input: { id, ...rest } }) =>
      createPageFromTemplate(context.db, defaultStorage(), context.principal, id, rest, context.meta),
    ),

  /** For the editor: fills a page that is open and still empty. */
  contentFor: sessionProcedure
    .input(Id.extend({ pageId: IdSchema }))
    .output(z.object({ content: TiptapNodeSchema }))
    .handler(({ context, input }) =>
      templateContentForPage(context.db, defaultStorage(), context.principal, input.id, input.pageId),
    ),
};
