import type { McpServer } from "@modelcontextprotocol/server";
import { DomainError } from "@octavo/core/errors";
import { EDIT_MODES, needsSection } from "@octavo/core/page-edit";
import { createPage, editPage } from "@octavo/core/pages";
import { hasScope } from "@octavo/core/principal";
import { z } from "zod";
import { pageUrl, spaceUrl, type ToolContext } from "../context.ts";
import { wikiLinkNote } from "../format.ts";
import { runTool } from "../guard.ts";
import { pageNotFound, parsePageRef, PRIVATE_SPACE_REF, resolveSpace } from "../resolve.ts";

const MAX_MARKDOWN = 200_000;

export const markdownParam = (what: string) =>
  z
    .string()
    .max(MAX_MARKDOWN)
    .describe(
      `${what} in GitHub-flavoured Markdown: headings (##), lists, task lists, tables, links, code blocks and ` +
        "callouts (`> [!NOTE]`, `> [!TIP]`, `> [!WARNING]`, `> [!CAUTION]`). Link other pages with [[Page title]] " +
        "(or [[Page title|shown text]]); it becomes a real link when a page with that title exists. Do not " +
        "repeat the title as a heading.",
    );

const writeOutput = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  space: z.object({ id: z.string(), name: z.string(), url: z.string() }),
  private: z.boolean(),
  version: z.number(),
  links: z
    .array(z.object({ title: z.string(), pageId: z.string().nullable() }))
    .describe("[[…]] links in the Markdown and the page each now points to (null: no such page)."),
});

const writeAnnotations = (title: string, destructive: boolean) => ({
  title,
  readOnlyHint: false,
  destructiveHint: destructive,
  idempotentHint: false,
  openWorldHint: false,
});

const MODE_HELP =
  '"append": add to the end. "prepend": add to the top. "append_to_section": add to the end of the section ' +
  'under `section` (before the next heading of the same or a higher level). "insert_after_heading": add ' +
  'directly below the `section` heading. "replace_section": replace what is under `section` (the heading ' +
  'stays unless your Markdown starts with a heading of the same level). "replace": overwrite the whole page.';

export function registerWriteTools(server: McpServer, ctx: ToolContext) {
  const notes = hasScope(ctx.principal, "notes");

  server.registerTool(
    "create_page",
    {
      title: "Create a page",
      description:
        "Create a new published page from Markdown, as the connected person. In the shared wiki, only do this " +
        "when the person asks you to: colleagues rely on it and will see the page." +
        (notes
          ? ` With space "${PRIVATE_SPACE_REF}" it becomes a private note that only the person can see; for ` +
            "facts you want to keep for later conversations use remember instead."
          : "") +
        " Pick the space with list_spaces (and optionally a parent page with list_pages to nest it). Returns " +
        "the new page's id and URL; share the URL with the person.",
      inputSchema: z.object({
        space: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .describe(
            `Space id, slug or exact name from list_spaces${notes ? `, or "${PRIVATE_SPACE_REF}" for a private note` : ""}.`,
          ),
        title: z.string().trim().min(1).max(200).describe("The page title."),
        markdown: markdownParam("Page content"),
        parent: z
          .string()
          .trim()
          .min(1)
          .max(2000)
          .optional()
          .describe("Id or URL of an existing page in the same space to nest the new page under."),
      }),
      outputSchema: writeOutput,
      annotations: writeAnnotations("Create a page", false),
    },
    ({ space: spaceRef, title, markdown, parent }) =>
      runTool(
        ctx,
        {
          action: "ai.page_create",
          access: "content",
          request: { space: spaceRef, parent: parent ?? null, chars: markdown.length },
        },
        async () => {
          const space = await resolveSpace(ctx, spaceRef);
          const parentId = parent ? parsePageRef(parent) : null;
          const created = await createPage(
            ctx.db,
            ctx.principal,
            { spaceId: space.id, parentId, title, markdown, status: "published" },
            ctx.meta,
          );
          const url = pageUrl(ctx, created.id);
          const isPrivate = space.kind === "personal";
          return {
            text:
              `Created "${created.title}" ${isPrivate ? "as a private note" : `in ${space.name}`}.\nid: ${created.id}\nurl: ${url}` +
              wikiLinkNote(created.wikiLinks),
            structured: {
              id: created.id,
              title: created.title,
              url,
              space: { id: space.id, name: space.name, url: spaceUrl(ctx, space.slug) },
              private: isPrivate,
              version: created.version,
              links: created.wikiLinks,
            },
            target: { type: "page", id: created.id, label: created.title },
            metadata: { spaceId: isPrivate ? "private" : space.id },
            private: isPrivate,
          };
        },
      ),
  );

  server.registerTool(
    "update_page",
    {
      title: "Edit a page",
      description:
        "Change an existing page, as the connected person. Edit as narrowly as the change allows: add to or " +
        "replace one section by its heading rather than rewriting the page; everything you do not touch keeps " +
        "its exact formatting (images, tables, colours). Fetch the page first so you know its headings. In the " +
        "shared wiki only edit when the person asks you to" +
        (notes ? "; private notes and memory entries you may keep up to date on your own" : "") +
        ". Earlier versions stay in the page history. Optionally renames the page.",
      inputSchema: z.object({
        id: z
          .string()
          .trim()
          .min(1)
          .max(2000)
          .describe("The page id (or URL) from search, fetch or list_pages."),
        mode: z.enum(EDIT_MODES).describe(MODE_HELP),
        markdown: markdownParam("The new content"),
        section: z
          .string()
          .trim()
          .min(1)
          .max(300)
          .optional()
          .describe(
            'For the section modes: the heading text, e.g. "Rollback", or a path when the text repeats, e.g. "macOS > Troubleshooting".',
          ),
        title: z.string().trim().min(1).max(200).optional().describe("A new title, only to rename the page."),
      }),
      outputSchema: writeOutput,
      annotations: writeAnnotations("Edit a page", true),
    },
    ({ id: ref, markdown, mode, section, title }) =>
      runTool(
        ctx,
        {
          action: "ai.page_update",
          access: "content",
          request: { ref, mode, rename: title !== undefined, chars: markdown.length },
        },
        async () => {
          const id = parsePageRef(ref);
          if (needsSection(mode) && !section) {
            throw new DomainError(
              "INVALID",
              `Mode "${mode}" needs \`section\`: the heading of the section to change.`,
            );
          }
          const updated = await editPage(
            ctx.db,
            ctx.principal,
            id,
            { mode, markdown, ...(section ? { section } : {}), ...(title ? { title } : {}) },
            ctx.meta,
          ).catch((error: unknown) => {
            throw error instanceof DomainError && error.code === "NOT_FOUND" ? pageNotFound(ref) : error;
          });
          const url = pageUrl(ctx, updated.id);
          const isPrivate = updated.space.kind === "personal";
          const verb: Record<(typeof EDIT_MODES)[number], string> = {
            append: "Added to the end of",
            prepend: "Added to the top of",
            replace: "Replaced the content of",
            replace_section: `Replaced the section "${section}" in`,
            insert_after_heading: `Inserted below the heading "${section}" in`,
            append_to_section: `Added to the section "${section}" in`,
          };
          return {
            text: `${verb[mode]} "${updated.title}".\nid: ${updated.id}\nurl: ${url}${wikiLinkNote(updated.wikiLinks)}`,
            structured: {
              id: updated.id,
              title: updated.title,
              url,
              space: {
                id: updated.space.id,
                name: updated.space.name,
                url: spaceUrl(ctx, updated.space.slug),
              },
              private: isPrivate,
              version: updated.version,
              links: updated.wikiLinks,
            },
            target: { type: "page", id: updated.id, label: updated.title },
            private: isPrivate,
          };
        },
      ),
  );
}
