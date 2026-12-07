import { m } from "@octavo/i18n/messages";
import { ArrowSquareOut, Globe, LinkBreak, PencilSimple } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { orpc } from "#/lib/orpc.ts";
import { PageIcon } from "./link-picker.tsx";
import { pageLinkId, safeHref } from "./links.ts";
import { ToolButton } from "./ui.tsx";
import { requestEditorUi } from "./ui-events.ts";

function LinkSummary({ href }: { href: string }) {
  const id = pageLinkId(href);
  const page = useQuery({
    ...orpc.page.get.queryOptions({ input: { id: id ?? "" } }),
    enabled: Boolean(id),
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (id) {
    return (
      <>
        <PageIcon icon={page.data?.icon ?? null} />
        <span className="min-w-0 flex-1 truncate text-sm text-fg">
          {page.data
            ? page.data.title || m.common_untitled()
            : page.isError
              ? m.editor_link_page_not_found()
              : "…"}
        </span>
      </>
    );
  }
  return (
    <>
      <Globe size={18} className="shrink-0 text-muted" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-sm text-fg">
        {href.replace(/^(https?:\/\/|mailto:)/, "")}
      </span>
    </>
  );
}

/** Small card when the cursor is on a link: where it goes, open, edit, remove. */
export function LinkCard({ editor }: { editor: Editor }) {
  const navigate = useNavigate();
  const href = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      e.isActive("link") ? ((e.getAttributes("link").href as string | undefined) ?? null) : null,
  });
  const safe = href ? safeHref(href) : null;
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="linkCard"
      shouldShow={({ editor: e, state }) =>
        e.isEditable && e.isFocused && state.selection.empty && e.isActive("link")
      }
      options={{ placement: "bottom-start", offset: 6, flip: true, shift: { padding: 8 } }}
      className="z-30 flex w-[min(22rem,calc(100vw-1.5rem))] items-center gap-2 rounded-lg border border-line bg-raised py-1 pr-1 pl-2.5 shadow-pop"
    >
      {safe ? (
        <LinkSummary href={safe} />
      ) : (
        <span className="flex-1 text-sm text-muted">{m.editor_link_invalid()}</span>
      )}
      <ToolButton
        label={m.editor_link_open()}
        icon={<ArrowSquareOut size={16} />}
        disabled={!safe}
        onClick={() => {
          if (!safe) return;
          const id = pageLinkId(safe);
          if (id) void navigate({ to: "/pages/$pageId", params: { pageId: id } });
          else window.open(safe, "_blank", "noopener,noreferrer");
        }}
      />
      <ToolButton
        label={m.editor_link_edit()}
        shortcut="Mod-k"
        icon={<PencilSimple size={16} />}
        onClick={() => requestEditorUi("link")}
      />
      <ToolButton
        label={m.editor_link_remove()}
        icon={<LinkBreak size={16} />}
        onClick={() => editor.chain().focus().extendMarkRange("link").unsetLink().run()}
      />
    </BubbleMenu>
  );
}
