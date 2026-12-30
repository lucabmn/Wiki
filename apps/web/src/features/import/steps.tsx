import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Checkbox } from "@octavo/ui/checkbox";
import { cx } from "@octavo/ui/cx";
import { Select } from "@octavo/ui/select";
import {
  File,
  FileCsv,
  FileDoc,
  FileHtml,
  FileMd,
  FilePdf,
  FileText,
  Folder,
  type Icon,
  WarningCircle,
} from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { type DragEvent, memo, type ReactNode, useCallback, useId, useRef, useState } from "react";
import { errorMessage } from "#/lib/errors.ts";
import { formatNumber } from "#/lib/format.ts";
import { ACCEPT, withDescendants } from "./plan.ts";
import { problemText } from "./problem-text.ts";
import type { ReadResult } from "./read.ts";
import type { Outcome, RunItem } from "./run.ts";
import { type ImportItem, MAX_ROWS } from "./types.ts";

const ICONS: Record<ImportItem["kind"], Icon> = {
  docx: FileDoc,
  pdf: FilePdf,
  markdown: FileMd,
  text: FileText,
  html: FileHtml,
  csv: FileCsv,
  folder: Folder,
  other: File,
};

/** Levels shown by indentation; deeper pages stay readable on a phone. */
const indent = (depth: number) => ({ paddingLeft: `${0.25 + Math.min(depth, 5) * 1.125}rem` });

const Problem = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="flex items-start gap-2 text-sm text-danger">
    <WarningCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
    {children}
  </p>
);

export function SpaceField({
  spaces,
  loading,
  value,
  onChange,
}: {
  spaces: { id: string; name: string }[];
  loading: boolean;
  value: string | null;
  onChange: (id: string) => void;
}) {
  if (loading) return null;
  if (!value) return <Problem>{m.import_no_space()}</Problem>;
  return (
    <div className="flex items-center gap-3">
      <span className="shrink-0 text-sm text-muted" aria-hidden>
        {m.import_space()}
      </span>
      <Select
        aria-label={m.import_space()}
        value={value}
        onValueChange={onChange}
        options={spaces.map((space) => ({ value: space.id, label: space.name }))}
      />
    </div>
  );
}

export function ChooseStep({
  onFiles,
  error,
  children,
}: {
  onFiles: (files: File[]) => void;
  error: string | null;
  children: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const take = (list: FileList) => {
    if (list.length) onFiles([...list]);
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    take(event.dataTransfer.files);
  };
  return (
    <>
      {children}
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={onDrop}
        className={cx(
          "flex flex-col items-center gap-4 rounded-lg border border-dashed px-5 py-10 text-center",
          "transition-colors duration-(--dur-fast)",
          dragging ? "border-mark bg-hover" : "border-line-strong",
        )}
      >
        <p className="hidden text-sm text-fg md:block">{m.import_drop()}</p>
        <Button variant="primary" onClick={() => input.current?.click()}>
          {m.import_choose()}
        </Button>
        <p className="max-w-xs text-xs text-balance text-subtle">{m.import_formats()}</p>
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          aria-label={m.import_choose()}
          className="hidden"
          onChange={(event) => {
            if (event.target.files) take(event.target.files);
            event.target.value = "";
          }}
        />
      </div>
      {error ? <Problem>{error}</Problem> : null}
    </>
  );
}

export function ProgressStep({ label, done, total }: { label: string; done: number; total: number }) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="flex flex-col gap-3 py-4">
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span className="min-w-0 truncate text-muted">{label}</span>
        {total ? (
          <span className="shrink-0 text-subtle tabular-nums">{m.import_progress({ done, total })}</span>
        ) : null}
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 overflow-hidden rounded-full bg-hover"
      >
        <div
          className="h-full rounded-full bg-ink transition-[width] duration-(--dur) ease-out"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

const Row = memo(function Row({
  item,
  title,
  checked,
  onToggle,
  onTitle,
}: {
  item: ImportItem;
  title: string;
  checked: boolean;
  onToggle: (id: string, checked: boolean) => void;
  onTitle: (id: string, title: string) => void;
}) {
  const id = useId();
  const TypeIcon = ICONS[item.kind];
  const notes = item.problem
    ? problemText(item.problem)
    : [
        item.doc?.droppedImages ? m.import_note_images({ count: item.doc.droppedImages }) : "",
        item.doc?.droppedRows ? m.import_note_rows({ count: formatNumber(MAX_ROWS) }) : "",
      ]
        .filter(Boolean)
        .join(" · ");
  return (
    <li style={indent(item.depth)} className="[contain-intrinsic-size:auto_40px] [content-visibility:auto]">
      <div className="flex min-h-10 items-center gap-2 pr-1">
        <span className="flex w-5 shrink-0 justify-center">
          {item.problem ? (
            <WarningCircle size={16} className="text-danger" aria-hidden />
          ) : (
            <Checkbox
              checked={checked}
              onCheckedChange={(next) => onToggle(item.id, next === true)}
              aria-label={m.import_row_select_aria({ title: title || item.fileName })}
              aria-describedby={notes ? id : undefined}
              className="relative after:absolute after:-inset-3"
            />
          )}
        </span>
        <TypeIcon size={16} className="shrink-0 text-subtle" aria-hidden />
        <div className={cx("min-w-0 flex-1 py-1", !checked && !item.problem && "opacity-60")}>
          {item.problem ? (
            <span className="block truncate px-1.5 text-sm text-fg">{item.fileName}</span>
          ) : (
            <input
              value={title}
              onChange={(event) => onTitle(item.id, event.target.value)}
              maxLength={200}
              aria-label={m.import_row_title_aria({ file: item.fileName })}
              className="h-8 w-full min-w-0 truncate rounded-md border border-transparent bg-transparent px-1.5 text-sm text-fg outline-none transition-[border-color,background-color] duration-(--dur-fast) hover:border-line focus-visible:border-line-strong focus-visible:bg-raised focus-visible:outline-2 focus-visible:outline-offset-0"
            />
          )}
          {notes ? (
            <p id={id} className={cx("px-1.5 text-xs", item.problem ? "text-danger" : "text-subtle")}>
              {notes}
            </p>
          ) : null}
        </div>
      </div>
    </li>
  );
});

export function ReviewStep({
  read,
  selected,
  onSelect,
  titles,
  onTitle,
  keepOriginal,
  onKeepOriginal,
  children,
}: {
  read: ReadResult;
  selected: ReadonlySet<string>;
  onSelect: (update: (selected: ReadonlySet<string>) => ReadonlySet<string>) => void;
  titles: ReadonlyMap<string, string>;
  onTitle: (id: string, title: string) => void;
  keepOriginal: boolean;
  onKeepOriginal: (keep: boolean) => void;
  children: ReactNode;
}) {
  const { items, ignored } = read;
  const pages = items.filter((item) => !item.problem);
  const all = selected.size === pages.length;

  // A page takes the pages below it along; below a page left out, single ones can still be picked.
  const toggle = useCallback(
    (id: string, checked: boolean) =>
      onSelect((before) => {
        const next = new Set(before);
        const usable = new Set(items.filter((item) => !item.problem).map((item) => item.id));
        for (const each of withDescendants(items, id))
          if (!checked) next.delete(each);
          else if (usable.has(each)) next.add(each);
        return next;
      }),
    [items, onSelect],
  );

  return (
    <>
      {children}
      <div className="-mx-2 flex flex-col">
        {pages.length ? (
          <div className="flex min-h-10 items-center gap-2 border-b border-line px-2">
            <span className="flex w-5 shrink-0 justify-center">
              <Checkbox
                checked={all}
                indeterminate={!all && selected.size > 0}
                onCheckedChange={(checked) =>
                  onSelect(() => new Set(checked === true ? pages.map((item) => item.id) : []))
                }
                aria-label={all ? m.import_select_none() : m.import_select_all()}
                className="relative after:absolute after:-inset-3"
              />
            </span>
            <span className="text-sm text-muted tabular-nums" aria-live="polite">
              {m.import_selected({ selected: selected.size, total: pages.length })}
            </span>
          </div>
        ) : null}
        <ul
          aria-label={m.import_list_aria()}
          className="max-h-[min(50dvh,26rem)] overflow-y-auto overscroll-contain px-1 py-1"
        >
          {items.map((item) => (
            <Row
              key={item.id}
              item={item}
              title={titles.get(item.id) ?? item.title}
              checked={selected.has(item.id)}
              onToggle={toggle}
              onTitle={onTitle}
            />
          ))}
        </ul>
      </div>
      {ignored ? <p className="text-xs text-subtle">{m.import_ignored({ count: ignored })}</p> : null}
      {items.some((item) => item.original) ? (
        <label className="flex min-h-8 items-center gap-2.5 self-start text-sm text-fg">
          <Checkbox checked={keepOriginal} onCheckedChange={(next) => onKeepOriginal(next === true)} />
          {m.import_keep_original()}
        </label>
      ) : null}
    </>
  );
}

export function ResultStep({
  items,
  outcomes,
  onNavigate,
}: {
  items: RunItem[];
  outcomes: ReadonlyMap<string, Outcome>;
  onNavigate: () => void;
}) {
  const depths = new Map<string, number>();
  for (const item of items) depths.set(item.id, item.parentId ? (depths.get(item.parentId) ?? 0) + 1 : 0);
  const done = items.flatMap((item) => {
    const page = outcomes.get(item.id)?.page;
    return page ? [{ item, page }] : [];
  });
  const failed = items.flatMap((item) => {
    const outcome = outcomes.get(item.id);
    return outcome && !outcome.page ? [{ item, outcome }] : [];
  });
  const remaining = items.length - done.length - failed.length;
  const images = done.reduce(
    (sum, { item }) =>
      sum +
      (item.doc
        ? item.doc.images.length - (outcomes.get(item.id)?.images.size ?? 0) + item.doc.droppedImages
        : 0),
    0,
  );
  const originals = done.filter(({ item }) => outcomes.get(item.id)?.originalFailed).length;
  const notes = [
    remaining ? m.import_remaining({ count: remaining }) : "",
    images ? m.import_images_missing({ count: images }) : "",
    originals ? m.import_original_missing({ count: originals }) : "",
  ].filter(Boolean);
  return (
    <>
      <div role="status">
        <p className="text-sm font-medium text-fg">{m.import_done({ count: done.length })}</p>
        {notes.length ? <p className="mt-1 text-sm text-muted">{notes.join(" · ")}</p> : null}
      </div>
      {failed.length ? (
        <section aria-label={m.import_failed({ count: failed.length })}>
          <p className="text-sm font-medium text-danger">{m.import_failed({ count: failed.length })}</p>
          <ul className="mt-1 max-h-[25dvh] overflow-y-auto">
            {failed.map(({ item, outcome }) => (
              <li key={item.id} className="py-1 text-sm">
                <span className="text-fg">{item.title}</span>{" "}
                <span className="text-muted">
                  {outcome.orphan ? m.import_error_parent() : errorMessage(outcome.error)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {done.length ? (
        <ul
          aria-label={m.import_done_aria()}
          className="-mx-2 max-h-[min(45dvh,22rem)] overflow-y-auto overscroll-contain"
        >
          {done.map(({ item, page }) => (
            <li
              key={item.id}
              style={indent(depths.get(item.id) ?? 0)}
              className="[contain-intrinsic-size:auto_36px] [content-visibility:auto]"
            >
              <Link
                to="/pages/$pageId"
                params={{ pageId: page.id }}
                onClick={onNavigate}
                className="flex min-h-9 items-center gap-2 rounded-md px-2 text-sm text-fg hover:bg-hover"
              >
                <FileText size={16} className="shrink-0 text-subtle" aria-hidden />
                <span className="min-w-0 truncate">{item.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
