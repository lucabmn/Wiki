import { m } from "@octavo/i18n/messages";
import { Extension } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion from "@tiptap/suggestion";
import { PageIcon } from "./link-picker.tsx";
import { pageHref } from "./links.ts";
import { findPages, type PageHit } from "./page-search.ts";
import { listRenderer } from "./suggestion-list.tsx";

function pageSuggestion(
  editor: Parameters<typeof Suggestion>[0]["editor"],
  char: string,
  allowSpaces: boolean,
) {
  const pluginKey = new PluginKey(`pageMention${char === "@" ? "At" : "Brackets"}`);
  return Suggestion<PageHit>({
    editor,
    pluginKey,
    char,
    allowSpaces,
    allow: ({ editor: e }) => !e.isActive("codeBlock") && !e.isActive("code"),
    items: async ({ query }) => {
      try {
        return await findPages(query);
      } catch {
        return [];
      }
    },
    command: ({ editor: e, range, props: page }) => {
      e.chain()
        .focus()
        .deleteRange(range)
        .insertContent([
          { type: "text", text: page.title, marks: [{ type: "link", attrs: { href: pageHref(page.id) } }] },
          { type: "text", text: " " },
        ])
        .run();
    },
    render: listRenderer<PageHit>({
      pluginKey,
      label: m.editor_block_page_link,
      empty: m.editor_link_no_page,
      toItem: (page) => ({
        id: page.id,
        label: page.title,
        icon: <PageIcon icon={page.icon} />,
        detail: page.spaceName,
      }),
    }),
  });
}

/** `@` or `[[` followed by a title links to another page (stored as a link to `/pages/<id>`). */
export const PageMention = Extension.create({
  name: "pageMention",
  addProseMirrorPlugins() {
    return [pageSuggestion(this.editor, "@", false), pageSuggestion(this.editor, "[[", true)];
  },
});
