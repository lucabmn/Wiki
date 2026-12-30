import { m } from "@octavo/i18n/messages";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import { TableKit } from "@tiptap/extension-table";
import TaskList from "@tiptap/extension-task-list";
import TextAlign from "@tiptap/extension-text-align";
import { Placeholder } from "@tiptap/extensions";
import StarterKit from "@tiptap/starter-kit";
import { Attachment } from "./attachment.tsx";
import { BlockKeys } from "./blocks.ts";
import { Callout } from "./callout.tsx";
import { Chip } from "./chip.ts";
import { CodeBlock } from "./code-block.tsx";
import { FileHandling } from "./file-handling.ts";
import { HeadingIds } from "./heading-ids.ts";
import { ImageNode } from "./image-node.ts";
import { LinkTarget } from "./link-ui.tsx";
import { safeHref } from "./links.ts";
import { ColorHighlight, TextColor } from "./marks.ts";
import { PageMention } from "./page-mention.tsx";
import { SlashCommand } from "./slash-menu.tsx";
import { PageTaskItem } from "./task-item.ts";

/** The node and mark set of an Octavo page; it must match what `@octavo/core/markdown` converts. */
export function pageExtensions(pageId: string) {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      codeBlock: false,
      dropcursor: { color: "var(--mark)", width: 2 },
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        defaultProtocol: "https",
        isAllowedUri: (url) => safeHref(url) !== null,
        HTMLAttributes: { rel: "noopener noreferrer nofollow", target: null },
      },
    }),
    CodeBlock,
    Callout,
    ImageNode,
    Attachment,
    TaskList,
    PageTaskItem,
    Chip,
    TableKit.configure({
      table: { resizable: true, cellMinWidth: 80, lastColumnResizable: false, allowTableNodeSelection: true },
    }),
    TextAlign.configure({
      types: ["heading", "paragraph"],
      alignments: ["left", "center", "right", "justify"],
    }),
    TextColor,
    ColorHighlight,
    Details.configure({ persist: false, HTMLAttributes: { class: "section-block" } }),
    DetailsSummary,
    DetailsContent,
    Placeholder.configure({
      includeChildren: true,
      showOnlyCurrent: false,
      placeholder: ({ node, editor }) => {
        if (node.type.name === "heading")
          return m.editor_block_heading({ level: node.attrs.level as number });
        if (node.type.name === "detailsSummary") return m.editor_placeholder_section_title();
        // Only the first line of an empty page invites writing; other empty lines stay quiet.
        return editor.isEmpty ? m.editor_placeholder_start() : "";
      },
    }),
    SlashCommand.configure({ pageId }),
    PageMention.configure({ pageId }),
    FileHandling.configure({ pageId }),
    LinkTarget,
    BlockKeys,
    HeadingIds,
  ];
}
