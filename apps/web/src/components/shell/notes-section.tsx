import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { IconButton } from "@octavo/ui/icon-button";
import { Tooltip } from "@octavo/ui/tooltip";
import { Brain, Plus } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useId } from "react";
import { PrivateMark } from "#/features/notes/marks.tsx";
import { newNoteKeys, personalSpaceQuery, useNewNote } from "#/features/notes/notes-actions.ts";
import { PageTree } from "./page-tree-view.tsx";
import { TreeStateProvider } from "./tree-state.tsx";

/** The private area in the sidebar: AI memory, then the person's own note tree. */
export function NotesSection() {
  const headingId = useId();
  const { data: space } = useQuery(personalSpaceQuery);
  const newNote = useNewNote();
  const params = useParams({ strict: false });
  const activePageId = "pageId" in params ? params.pageId : undefined;

  return (
    <section aria-labelledby={headingId} className="flex flex-col">
      <div className="flex h-7 items-center justify-between pr-0 pl-2">
        <span className="flex items-center gap-1.5">
          <Link
            to="/notes"
            id={headingId}
            className="rounded-sm text-xs font-medium text-subtle hover:text-fg data-[status=active]:text-fg"
          >
            {m.nav_notes()}
          </Link>
          <PrivateMark size={12} />
        </span>
        <Tooltip content={m.common_with_shortcut({ label: m.notes_new(), keys: newNoteKeys() })} side="right">
          <IconButton
            label={m.notes_new()}
            size="sm"
            aria-keyshortcuts="Control+Alt+N Meta+Alt+N"
            className="size-6"
            disabled={newNote.isPending}
            onClick={() => newNote.mutate(null)}
          >
            <Plus size={14} />
          </IconButton>
        </Tooltip>
      </div>
      <Link
        to="/memory"
        className={cx(
          "group/row relative flex h-[30px] items-center gap-1.5 rounded-md pr-1 pl-1 text-[13px] text-muted",
          "hover:bg-hover hover:text-fg data-[status=active]:bg-active data-[status=active]:font-medium data-[status=active]:text-fg",
        )}
      >
        {({ isActive }) => (
          <>
            {isActive ? (
              <span aria-hidden className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-sm bg-mark" />
            ) : null}
            <span className="inline-flex size-5 items-center justify-center text-[var(--space-plum)]">
              <Brain size={14} weight={isActive ? "fill" : "bold"} />
            </span>
            <span className="truncate pl-1">{m.nav_memory()}</span>
          </>
        )}
      </Link>
      {space ? (
        <TreeStateProvider>
          <PageTree space={space} activePageId={activePageId} indent={false} />
        </TreeStateProvider>
      ) : null}
    </section>
  );
}
