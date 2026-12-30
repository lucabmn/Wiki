import type { TiptapNode } from "@octavo/core/markdown";
import { m } from "@octavo/i18n/messages";
import { toast } from "@octavo/ui/toast";
import { FileText } from "@phosphor-icons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { lazy, type ReactNode, Suspense, useState } from "react";
import { BUILTIN_TEMPLATES } from "#/features/templates/builtin.ts";
import type { PickedTemplate } from "#/features/templates/template-picker.tsx";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";

const TemplatePicker = lazy(() =>
  import("#/features/templates/template-picker.tsx").then((x) => ({ default: x.TemplatePicker })),
);

const MAX_OWN = 4;
const MAX_BUILTIN = 3;

/** Fills the empty page and puts the cursor in the first empty line. */
function insert(editor: Editor, content: TiptapNode) {
  // Something was typed while the template loaded: that wins.
  if (editor.isDestroyed || !editor.isEmpty) return;
  editor.chain().focus().setContent(content, { emitUpdate: true }).run();
  let target = 1;
  editor.state.doc.descendants((node, pos) => {
    if (target > 1) return false;
    if (node.isTextblock && node.content.size === 0) target = pos + 1;
    return true;
  });
  editor.commands.setTextSelection(target);
}

function StartingPoint({
  icon,
  disabled,
  onClick,
  children,
}: {
  icon?: ReactNode;
  disabled: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="starting-point"
    >
      {icon}
      <span className="truncate">{children}</span>
    </button>
  );
}

/** Templates offered while the page is empty, the team's own first; typing anything hides them. */
export function StartingPoints({ editor, pageId }: { editor: Editor; pageId: string }) {
  const empty = useEditorState({ editor, selector: ({ editor: e }) => e.isEmpty });
  const [picking, setPicking] = useState(false);
  const page = useQuery({ ...orpc.page.get.queryOptions({ input: { id: pageId } }), enabled: empty });
  const spaceId = page.data?.space.id;
  const own = useQuery({
    ...orpc.templates.list.queryOptions({ input: { spaceId: spaceId ?? "" } }),
    enabled: empty && Boolean(spaceId),
  });
  const use = useMutation({
    mutationFn: async (template: PickedTemplate) =>
      template.kind === "own"
        ? (await client.templates.contentFor({ id: template.id, pageId })).content
        : template.content(),
    onSuccess: (content) => {
      setPicking(false);
      // After the dialog gave the focus back.
      window.setTimeout(() => insert(editor, content));
    },
    onError: (error) =>
      toast.add({ title: m.templates_toast_not_used(), description: errorMessage(error), type: "error" }),
  });
  if (!empty) return null;

  const ours = (own.data ?? []).slice(0, MAX_OWN);
  return (
    <div className="starting-points" contentEditable={false}>
      <span className="text-sm text-subtle">{m.templates_start_with()}</span>
      {ours.map((t) => (
        <StartingPoint
          key={t.id}
          icon={t.icon ? <span aria-hidden>{t.icon}</span> : <FileText size={16} />}
          disabled={use.isPending}
          onClick={() => use.mutate({ kind: "own", id: t.id, name: t.name })}
        >
          {t.name}
        </StartingPoint>
      ))}
      {BUILTIN_TEMPLATES.slice(0, MAX_BUILTIN).map((t) => (
        <StartingPoint
          key={t.id}
          icon={<t.icon size={16} />}
          disabled={use.isPending}
          onClick={() => use.mutate({ kind: "builtin", id: t.id, name: t.label(), content: t.content })}
        >
          {t.label()}
        </StartingPoint>
      ))}
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setPicking(true)}
        className="starting-point starting-point-all"
      >
        {m.templates_all()}
      </button>
      {picking ? (
        <Suspense>
          <TemplatePicker
            spaceId={spaceId}
            useLabel={m.templates_use()}
            busy={use.isPending}
            onUse={(template) => use.mutate(template)}
            onClose={() => setPicking(false)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
