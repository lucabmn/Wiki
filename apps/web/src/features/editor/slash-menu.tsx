import { m } from "@octavo/i18n/messages";
import { Extension } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion from "@tiptap/suggestion";
import { ALL_BLOCKS, type BlockAction, filterActions } from "./actions.ts";
import { listRenderer } from "./suggestion-list.tsx";

/** `/` opens a searchable block list: an accelerator for the toolbar's insert controls. */
export const SlashCommand = Extension.create<{ pageId: string }>({
  name: "slashCommand",
  addOptions() {
    return { pageId: "" };
  },
  addProseMirrorPlugins() {
    const pluginKey = new PluginKey("slashCommand");
    const ctx = { pageId: this.options.pageId };
    return [
      Suggestion<BlockAction>({
        editor: this.editor,
        pluginKey,
        char: "/",
        allowSpaces: false,
        // Never inside code, where a slash is just a slash.
        allow: ({ editor }) => !editor.isActive("codeBlock"),
        items: ({ query }) => filterActions(ALL_BLOCKS, query),
        command: ({ editor, range, props }) => {
          editor.chain().focus().deleteRange(range).run();
          props.run(editor, ctx);
        },
        render: listRenderer<BlockAction>({
          pluginKey,
          label: m.editor_slash_aria,
          empty: m.editor_slash_empty,
          toItem: (action) => ({ id: action.id, label: action.label(), icon: <action.icon size={16} /> }),
        }),
      }),
    ];
  },
});
