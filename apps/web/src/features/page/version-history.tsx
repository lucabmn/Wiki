import { m } from "@octavo/i18n/messages";
import type { TiptapNode } from "@octavo/core/markdown";
import { Avatar } from "@octavo/ui/avatar";
import { Button } from "@octavo/ui/button";
import { cx } from "@octavo/ui/cx";
import { Sheet } from "@octavo/ui/sheet";
import { Skeleton } from "@octavo/ui/skeleton";
import { Spinner } from "@octavo/ui/spinner";
import { toast } from "@octavo/ui/toast";
import { ClockCounterClockwise } from "@phosphor-icons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { errorMessage } from "#/lib/errors.ts";
import { dateTimeFormat, timeAgo } from "#/lib/format.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { ContentView } from "./content-view.tsx";

/** "Dec 7, 2026, 2:31 PM" in the reader's language; called while rendering. */
const formatDateTime = (date: Date | string) =>
  dateTimeFormat({ dateStyle: "medium", timeStyle: "short" }).format(new Date(date));

type Restored = Awaited<ReturnType<typeof client.page.restoreVersion>>;

export type VersionHistoryProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  page: {
    id: string;
    title: string;
    content: TiptapNode;
    updatedAt: Date;
    canEdit: boolean;
    author: { name: string; image: string | null } | null;
  };
  /** Called before restoring, so unsaved edits are written first. */
  beforeRestore: () => Promise<boolean>;
  onRestored: (record: Restored) => void;
};

function Row({
  selected,
  onSelect,
  title,
  when,
  author,
  label,
}: {
  selected: boolean;
  onSelect: () => void;
  title: string;
  when: Date;
  author: { name: string; image: string | null } | null;
  label?: string;
}) {
  return (
    <li>
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={onSelect}
        className={cx(
          "relative flex w-full flex-col gap-1 rounded-md px-3 py-2 text-left",
          selected ? "bg-active" : "hover:bg-hover",
        )}
      >
        {selected ? (
          <span className="absolute inset-y-2 left-0 w-0.5 rounded-pill bg-mark" aria-hidden />
        ) : null}
        <span className="flex items-center gap-2 text-sm text-fg">
          {formatDateTime(when)}
          {label ? <span className="text-xs text-subtle">{label}</span> : null}
        </span>
        <span className="flex items-center gap-1.5 text-xs text-muted">
          {author ? <Avatar name={author.name} src={author.image} size={16} /> : null}
          <span className="truncate">{author?.name ?? m.page_history_someone()}</span>
          <span aria-hidden className="text-subtle">
            {timeAgo(when)}
          </span>
        </span>
        {title ? <span className="truncate text-xs text-subtle">{title}</span> : null}
      </button>
    </li>
  );
}

/** Saved versions of a page: pick one to preview it, restore it as a new version. */
export function VersionHistory({ open, onOpenChange, page, beforeRestore, onRestored }: VersionHistoryProps) {
  const [selected, setSelected] = useState<string>("current");
  const [confirming, setConfirming] = useState(false);
  const versions = useQuery({
    ...orpc.page.versions.queryOptions({ input: { id: page.id } }),
    enabled: open,
  });
  const preview = useQuery({
    ...orpc.page.version.queryOptions({ input: { id: page.id, versionId: selected } }),
    enabled: open && selected !== "current",
  });
  const restore = useMutation({
    mutationFn: async (versionId: string) => {
      if (!(await beforeRestore())) throw new Error(m.page_history_error_unsaved());
      return client.page.restoreVersion({ id: page.id, versionId });
    },
    onSuccess: (record) => {
      onRestored(record);
      toast.add({
        title: m.page_history_toast_restored_title(),
        description: m.page_history_toast_restored_body(),
      });
      setConfirming(false);
      setSelected("current");
      void versions.refetch();
      onOpenChange(false);
    },
    onError: (error) =>
      toast.add({
        type: "error",
        title: m.page_history_toast_not_restored(),
        description: errorMessage(error),
      }),
  });

  const doc = selected === "current" ? page.content : preview.data?.content;
  const chosen = versions.data?.find((v) => v.id === selected);

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setConfirming(false);
          setSelected("current");
        }
      }}
      title={m.page_history_title()}
      icon={<ClockCounterClockwise size={18} />}
    >
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav
          aria-label={m.page_history_versions_aria()}
          className="max-h-52 shrink-0 overflow-y-auto border-b border-line p-2 md:max-h-none md:w-72 md:border-r md:border-b-0"
        >
          <ul className="space-y-0.5">
            <Row
              selected={selected === "current"}
              onSelect={() => {
                setSelected("current");
                setConfirming(false);
              }}
              title={page.title}
              when={page.updatedAt}
              author={page.author}
              label={m.page_history_current()}
            />
            {versions.isPending ? (
              <li className="space-y-2 p-3">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-28" />
              </li>
            ) : versions.isError ? (
              <li className="p-3 text-sm text-danger">{m.page_history_load_failed()}</li>
            ) : versions.data.length === 0 ? (
              <li className="p-3 text-sm text-muted">{m.page_history_empty()}</li>
            ) : (
              versions.data.map((v) => (
                <Row
                  key={v.id}
                  selected={selected === v.id}
                  onSelect={() => {
                    setSelected(v.id);
                    setConfirming(false);
                  }}
                  title={v.title}
                  when={v.createdAt}
                  author={v.author}
                />
              ))
            )}
          </ul>
        </nav>
        <section aria-label={m.page_history_preview_aria()} className="flex min-h-0 flex-1 flex-col">
          {selected !== "current" && page.canEdit ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-6 py-2.5 text-sm">
              <span className="flex-1 text-muted">
                {confirming
                  ? m.page_history_restore_confirm()
                  : m.page_history_version_from({ date: chosen ? formatDateTime(chosen.createdAt) : "…" })}
              </span>
              {confirming ? (
                <>
                  <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                    {m.common_cancel()}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={restore.isPending}
                    onClick={() => restore.mutate(selected)}
                  >
                    {restore.isPending ? <Spinner size={14} /> : null}
                    {m.page_history_restore()}
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => setConfirming(true)}>
                  {m.page_history_restore_this()}
                </Button>
              )}
            </div>
          ) : null}
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8 md:px-10">
            {doc ? (
              <div className="mx-auto max-w-[72ch]">
                <h1 className="mb-8 font-display text-3xl leading-[1.08] text-fg">
                  {(selected === "current" ? page.title : preview.data?.title) || m.common_untitled()}
                </h1>
                <ContentView doc={doc} anchors={false} />
              </div>
            ) : preview.isError ? (
              <p className="text-sm text-danger">{m.page_history_version_load_failed()}</p>
            ) : (
              <div className="mx-auto max-w-[72ch] space-y-3">
                <Skeleton className="h-10 w-2/3" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-5/6" />
              </div>
            )}
          </div>
        </section>
      </div>
    </Sheet>
  );
}
