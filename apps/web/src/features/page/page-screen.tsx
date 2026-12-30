import { m } from "@octavo/i18n/messages";
import { outlineOf, plainText, type TiptapNode, tiptapToMarkdown } from "@octavo/core/markdown";
import { Button } from "@octavo/ui/button";
import { SpaceTile } from "@octavo/ui/space-tile";
import { toast } from "@octavo/ui/toast";
import { Check, PencilSimple } from "@phosphor-icons/react";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Crumb } from "#/components/shell/top-bar.tsx";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { PageComments } from "#/features/comments/page-comments.tsx";
import { PRINT_ROOT, usePrintable } from "#/features/export/print.ts";
import { ShareButton } from "#/features/share/share-button.tsx";
import { PageLinks } from "#/features/notes/page-links.tsx";
import { PagePrivacy } from "#/features/notes/page-privacy.tsx";
import { PublishNoteButton } from "#/features/notes/publish-note-dialog.tsx";
import { chipsToLinks } from "#/features/editor/chip-doc.ts";
import { hasPendingUploads, withoutPendingUploads } from "#/features/editor/uploads.ts";
import {
  ReadBar,
  ReadDialogs,
  ReadMarks,
  ReadMenuItem,
  usePageReads,
} from "#/features/read-requests/page-reads.tsx";
import { usePageCopies } from "#/features/templates/page-copies.tsx";
import { usePageTicks } from "#/features/tasks/use-page-ticks.ts";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { ConflictDialog, type ConflictInfo } from "./conflict-dialog.tsx";
import { docShape } from "./doc-shape.ts";
import { ContentView } from "./content-view.tsx";
import {
  KnowledgeDialogs,
  KnowledgeMarks,
  KnowledgeMenuItems,
  usePageKnowledge,
} from "#/features/ai/page-knowledge.tsx";
import { OutlinePopover } from "./outline-popover.tsx";
import { OutlineRail } from "./outline-rail.tsx";
import { FavoriteButton, PageOverflow } from "./page-actions.tsx";
import { PageHeader } from "./page-header.tsx";
import { SaveState } from "./save-state.tsx";
import { type PagePatch, useAutosave } from "./use-autosave.ts";
import { VersionHistory } from "./version-history.tsx";

const PageEditor = lazy(() => import("#/features/editor/page-editor.tsx"));

/** Editor changes are collected for this long before the JSON is serialised and queued. */
const EDIT_BATCH_MS = 250;

/** Only render the editor after hydration; the server and first paint show the read view. */
const noSubscribe = () => () => undefined;

/** What the editor holds, as pages store it. */
const docOf = (editor: Editor) => chipsToLinks(editor.getJSON() as TiptapNode);

function useHydrated() {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
}

export function PageScreen({ id, edit }: { id: string; edit: boolean }) {
  const { data: page } = useSuspenseQuery(orpc.page.get.queryOptions({ input: { id } }));
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const hydrated = useHydrated();
  const pageKey = orpc.page.get.queryKey({ input: { id } });
  const editing = edit && page.canEdit;

  const [title, setTitle] = useState(page.title);
  const [icon, setIcon] = useState(page.icon);
  const [liveDoc, setLiveDoc] = useState<TiptapNode>(page.content);
  const [editorKey, setEditorKey] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [conflict, setConflict] = useState<ConflictInfo | null>(null);
  const [conflictOpen, setConflictOpen] = useState(false);
  const knowledge = usePageKnowledge(page);
  const reads = usePageReads(page);
  const ticks = usePageTicks(page);
  usePrintable();
  const [toolbarSlot, setToolbarSlot] = useState<HTMLDivElement | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const editTimer = useRef<number | undefined>(undefined);
  const editDirty = useRef(false);
  const savedShape = useRef(docShape(page.content));
  const refreshAuthor = useRef(true);

  const autosave = useAutosave(id, page.version, (record) => {
    queryClient.setQueryData(pageKey, (old) =>
      old
        ? {
            ...old,
            title: record.title,
            icon: record.icon,
            content: record.content,
            contentMarkdown: record.contentMarkdown,
            version: record.version,
            status: record.status,
            updatedAt: record.updatedAt,
          }
        : old,
    );
    // The meta line and history name the last editor; refetch once after the first save of a session.
    if (refreshAuthor.current) {
      refreshAuthor.current = false;
      void queryClient.invalidateQueries({ queryKey: pageKey });
    }
  });
  const { setVersion, status, schedule, flush } = autosave;

  // While reading, follow the server's version (refetches, restores, other people's saves).
  useEffect(() => {
    if (!editing) setVersion(page.version);
  }, [editing, page.version, setVersion]);

  useEffect(() => {
    // Feeds "Continue reading"; failures here never matter to the reader.
    client.page.recordView({ id }).catch(() => undefined);
  }, [id]);

  useEffect(() => {
    if (status !== "conflict") return;
    void queryClient.fetchQuery({ ...orpc.page.get.queryOptions({ input: { id } }), staleTime: 0 }).then(
      (latest) => {
        setConflict({ by: latest.updatedByUser?.name ?? null, at: latest.updatedAt });
        setConflictOpen(true);
      },
      () => {
        setConflict(null);
        setConflictOpen(true);
      },
    );
  }, [status, id, queryClient]);

  /** Serialises the editor now and queues it; called on every pause and before flushing. */
  const commitEditor = useCallback(() => {
    window.clearTimeout(editTimer.current);
    const editor = editorRef.current;
    if (!editDirty.current || !editor) return;
    editDirty.current = false;
    const doc = docOf(editor);
    setLiveDoc(doc);
    const content = withoutPendingUploads(doc);
    const shape = docShape(content);
    // Opening the editor normalises the document; that alone is not an edit worth a new version.
    if (shape === savedShape.current) return;
    savedShape.current = shape;
    schedule({ content });
  }, [schedule]);

  const onEditorChange = useCallback(() => {
    editDirty.current = true;
    window.clearTimeout(editTimer.current);
    editTimer.current = window.setTimeout(commitEditor, EDIT_BATCH_MS);
  }, [commitEditor]);

  const onEditorReady = useCallback((editor: Editor | null) => {
    editorRef.current = editor;
    // The editor normalises what it loads (default attributes, a trailing paragraph); compare later
    // edits with what it shows now, so opening and closing without changes never saves a version.
    if (editor) savedShape.current = docShape(withoutPendingUploads(docOf(editor)));
  }, []);

  const flushAll = useCallback(async () => {
    commitEditor();
    return flush();
  }, [flush, commitEditor]);

  useBlocker({
    shouldBlockFn: async () => {
      if (!editing) return false;
      if (await flushAll()) return false;
      return !window.confirm(m.page_leave_confirm());
    },
    enableBeforeUnload: () => editing && (autosave.hasUnsaved() || editDirty.current),
  });

  const copies = usePageCopies(page, () => (editing ? flushAll() : Promise.resolve(true)));

  const currentDoc = (): TiptapNode => (editorRef.current ? docOf(editorRef.current) : liveDoc);
  const markdown = () => tiptapToMarkdown(withoutPendingUploads(editing ? currentDoc() : page.content));

  const setEditing = (on: boolean) =>
    navigate({ to: "/pages/$pageId", params: { pageId: id }, search: on ? { edit: 1 } : {}, replace: true });

  const startEditing = async () => {
    // Start from the newest server copy so the first save does not run into a stale version.
    const latest = await queryClient
      .fetchQuery({ ...orpc.page.get.queryOptions({ input: { id } }), staleTime: 0 })
      .catch(() => null);
    const from = latest ?? page;
    refreshAuthor.current = true;
    autosave.reset(from.version);
    setTitle(from.title);
    setIcon(from.icon);
    setLiveDoc(from.content);
    savedShape.current = docShape(from.content);
    setEditorKey((k) => k + 1);
    await setEditing(true);
  };

  /** Saves and shows the reading view; false when something still needs the author. */
  const finishEditing = async (): Promise<boolean> => {
    if (editorRef.current && hasPendingUploads(editorRef.current.getJSON() as TiptapNode)) {
      toast.add({
        title: m.page_toast_uploads_running_title(),
        description: m.page_toast_uploads_running_body(),
      });
      return false;
    }
    if (await flushAll()) {
      await setEditing(false);
      return true;
    }
    if (autosave.status !== "conflict")
      toast.add({
        type: "error",
        title: m.page_toast_not_saved_title(),
        description: m.page_toast_not_saved_body(),
      });
    return false;
  };

  const publish = async () => {
    if (editing && !(await flushAll())) return;
    try {
      const record = await client.page.publish({ id });
      if (record) setVersion(record.version);
      await queryClient.invalidateQueries({ queryKey: pageKey });
      toast.add({ title: m.page_toast_published() });
    } catch (error) {
      toast.add({
        type: "error",
        title: m.page_toast_not_published(),
        description: errorMessage(error),
      });
    }
  };

  const queue = (patch: PagePatch) => autosave.schedule(patch);

  const loadTheirs = async () => {
    const latest = await queryClient.fetchQuery({
      ...orpc.page.get.queryOptions({ input: { id } }),
      staleTime: 0,
    });
    autosave.reset(latest.version);
    refreshAuthor.current = true;
    editDirty.current = false;
    setTitle(latest.title);
    setIcon(latest.icon);
    setLiveDoc(latest.content);
    savedShape.current = docShape(latest.content);
    setEditorKey((k) => k + 1);
    setConflictOpen(false);
  };

  const keepMine = async () => {
    const latest = await queryClient.fetchQuery({
      ...orpc.page.get.queryOptions({ input: { id } }),
      staleTime: 0,
    });
    editDirty.current = false;
    refreshAuthor.current = true;
    const ok = await autosave.overwrite(
      { title, icon, content: withoutPendingUploads(currentDoc()) },
      latest.version,
    );
    if (ok) {
      setConflictOpen(false);
      toast.add({
        title: m.page_conflict_toast_kept_title(),
        description: m.page_conflict_toast_kept_body(),
      });
    }
  };

  const outline = useMemo(
    () => outlineOf(editing ? liveDoc : page.content),
    [editing, liveDoc, page.content],
  );
  const author = page.updatedByUser ?? page.createdByUser;
  // A page nobody has written yet opens with the cursor in the title.
  const [newPage] = useState(() => !page.title && !plainText(page.content).trim());

  const crumbs: Crumb[] = [
    {
      // The private space is stored under an English name; the app has its own.
      label: page.space.kind === "personal" ? m.nav_notes() : page.space.name,
      leading: <SpaceTile color={page.space.color} icon={page.space.icon} size={18} />,
      link: { to: "/spaces/$spaceSlug", params: { spaceSlug: page.space.slug } },
    },
    // A parent the reader may not see shows as "…", without its title or a link.
    ...page.breadcrumb.map((b): Crumb =>
      b.hidden
        ? { label: "…" }
        : { label: b.title || m.common_untitled(), link: { to: "/pages/$pageId", params: { pageId: b.id } } },
    ),
    { label: (editing ? title : page.title) || m.common_untitled() },
  ];

  const readView = <ContentView doc={page.content} ticks={ticks} />;

  return (
    <>
      <KnowledgeDialogs knowledge={knowledge} />
      <ReadDialogs reads={reads} />
      {copies.dialogs}
      <TopBar
        crumbs={crumbs}
        actions={
          <>
            {editing ? (
              <SaveState
                status={autosave.status}
                errorMessage={autosave.errorMessage}
                onResolve={() => setConflictOpen(true)}
                onRetry={() => void flushAll()}
              />
            ) : null}
            <OutlinePopover items={outline} />
            {page.canEdit && page.status === "draft" ? (
              <Button variant="mark" size="sm" onClick={() => void publish()}>
                {m.page_action_publish()}
              </Button>
            ) : null}
            <PublishNoteButton pageId={page.id} />
            {page.space.kind === "standard" ? (
              <ShareButton pageId={page.id} restricted={page.restricted} />
            ) : null}
            <FavoriteButton id={page.id} on={page.isFavorite} />
            {page.canEdit ? (
              editing ? (
                <Button variant="primary" size="sm" onClick={() => void finishEditing()}>
                  <Check size={14} weight="bold" /> {m.page_action_done()}
                </Button>
              ) : (
                <Button variant="secondary" size="sm" onClick={() => void startEditing()}>
                  <PencilSimple size={14} /> {m.page_action_edit()}
                </Button>
              )
            ) : null}
            <PageOverflow
              canEdit={page.canEdit}
              extra={
                <>
                  {copies.items}
                  <ReadMenuItem reads={reads} />
                  <KnowledgeMenuItems knowledge={knowledge} />
                </>
              }
              copyLink={page.space.kind !== "standard"}
              exports={{
                pageId: page.id,
                title: editing ? title : page.title,
                markdown,
                save: () => (editing ? flushAll() : Promise.resolve(true)),
                leaveEditor: () => (editing ? finishEditing() : Promise.resolve(true)),
              }}
              onHistory={() => {
                commitEditor();
                setHistoryOpen(true);
              }}
              onTrash={async () => {
                try {
                  await client.page.trash({ id });
                  await queryClient.invalidateQueries();
                  toast.add({ title: m.page_toast_trashed() });
                  await navigate({ to: "/spaces/$spaceSlug", params: { spaceSlug: page.space.slug } });
                } catch (error) {
                  toast.add({
                    type: "error",
                    title: m.page_toast_not_trashed(),
                    description: errorMessage(error),
                  });
                }
              }}
            />
          </>
        }
      />
      {editing ? (
        // The formatting toolbar sticks under the top bar; the editor fills it once loaded, so nothing jumps.
        <div
          ref={setToolbarSlot}
          className="sticky top-12 z-[9] hidden h-11 border-b border-line bg-panel/95 backdrop-blur-sm md:block [&>*]:mx-auto [&>*]:max-w-[64rem]"
        />
      ) : null}
      <div className="px-5 pt-12 pb-24 text-md [--col:70ch] md:px-10 md:pt-16 min-[1440px]:grid min-[1440px]:grid-cols-[minmax(0,1fr)_minmax(0,var(--col))_minmax(0,1fr)] min-[1440px]:gap-x-14 [:root[data-reading=wide]_&]:[--col:88ch]">
        <article {...PRINT_ROOT} className="mx-auto w-full max-w-(--col) min-w-0 min-[1440px]:col-start-2">
          <PageHeader
            editing={editing}
            title={editing ? title : page.title}
            icon={editing ? icon : page.icon}
            status={page.status}
            isPrivate={page.space.defaultAccess === "none" && page.space.kind !== "personal"}
            meta={
              <>
                <ReadMarks reads={reads} />
                <KnowledgeMarks knowledge={knowledge} />
                <PagePrivacy pageId={id} />
              </>
            }
            author={author}
            updatedAt={page.updatedAt}
            autoFocusTitle={editing && newPage}
            onTitleChange={(value) => {
              setTitle(value);
              queue({ title: value });
            }}
            onIconChange={(value) => {
              setIcon(value);
              queue({ icon: value });
            }}
            onEnterBody={() => {
              const ed = editorRef.current;
              if (!ed) return;
              // Tiptap's focus command waits a frame; move focus now so the next keystroke lands in the body.
              ed.view.focus();
              ed.commands.focus("start");
            }}
          />
          {editing && hydrated ? (
            <Suspense fallback={readView}>
              <PageEditor
                key={editorKey}
                pageId={id}
                content={liveDoc}
                onChange={onEditorChange}
                onReady={onEditorReady}
                fallback={readView}
                toolbarSlot={toolbarSlot}
              />
            </Suspense>
          ) : (
            readView
          )}
          {editing ? null : <ReadBar reads={reads} className="mt-14 print:hidden" />}
          <PageLinks pageId={id} className="mt-16 print:hidden" />
          {page.isPrivate ? null : (
            <div className="mt-16 text-base print:hidden">
              <PageComments pageId={id} />
            </div>
          )}
        </article>
        <aside className="hidden w-[220px] text-base min-[1440px]:col-start-3 min-[1440px]:block">
          <OutlineRail items={outline} />
        </aside>
      </div>
      <VersionHistory
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        page={{
          id,
          title: page.title,
          content: page.content,
          updatedAt: page.updatedAt,
          canEdit: page.canEdit,
          author: author ? { name: author.name, image: author.image } : null,
        }}
        beforeRestore={() => (editing ? flushAll() : Promise.resolve(true))}
        onRestored={(record) => {
          autosave.reset(record.version);
          editDirty.current = false;
          setTitle(record.title);
          setIcon(record.icon);
          setLiveDoc(record.content);
          savedShape.current = docShape(record.content);
          setEditorKey((k) => k + 1);
          void queryClient.invalidateQueries({ queryKey: pageKey });
        }}
      />
      <ConflictDialog
        open={conflictOpen}
        onOpenChange={setConflictOpen}
        info={conflict}
        onOverwrite={keepMine}
        onLoadTheirs={() => void loadTheirs()}
        onCopyMine={async () => {
          await navigator.clipboard.writeText(`# ${title || m.common_untitled()}\n\n${markdown()}`);
        }}
      />
    </>
  );
}
