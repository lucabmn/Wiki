import type { AppOutputs } from "@octavo/api";
import { MEMORY_KINDS } from "@octavo/core/memory-kinds";
import { MAX_IMPORT_CHARS, normalizeTags } from "@octavo/core/memory-options";
import { Button } from "@octavo/ui/button";
import { Checkbox } from "@octavo/ui/checkbox";
import { cx } from "@octavo/ui/cx";
import { Sheet } from "@octavo/ui/sheet";
import {
  ArrowLeft,
  CaretDown,
  CheckCircle,
  DownloadSimple,
  FileArrowUp,
  ShieldCheck,
  WarningCircle,
} from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import { type DragEvent, memo, useCallback, useId, useMemo, useRef, useState } from "react";
import { errorMessage } from "#/components/shell/network-status.tsx";
import { client } from "#/lib/orpc.ts";
import { kindLabel } from "./memory-kinds.tsx";
import type { MemoryKind, MemoryTagCount } from "./memory-params.ts";
import { TagEditor } from "./memory-tags.tsx";

type Preview = AppOutputs["notes"]["previewImport"];
type Candidate = Preview["candidates"][number];
type Result = AppOutputs["notes"]["commitImport"];

type Row = Candidate & { selected: boolean };

const ACCEPT = ".txt,.md,.markdown,.json,text/plain,text/markdown,application/json";
const count = new Intl.NumberFormat("en");

/** Flagged candidates start unchecked: probably not worth importing as they are. */
const flagged = (c: Candidate) => c.empty || c.tooLong || c.duplicate !== null || c.duplicateOfIndex !== null;

function duplicateText(c: Candidate): string | null {
  if (c.duplicate) {
    const title = c.duplicate.title || "Untitled";
    return c.duplicate.match === "similar" ? `Similar to “${title}”` : `Already saved as “${title}”`;
  }
  if (c.duplicateOfIndex !== null) return `Same as #${c.duplicateOfIndex + 1}`;
  return null;
}

const HINTS = [
  { app: "ChatGPT", where: "Settings › Personalization › Manage memories, then copy them all" },
  { app: "Claude", where: "Settings › Capabilities › Memory, then copy the summary" },
];

function PasteStep({
  text,
  setText,
  error,
  setError,
}: {
  text: string;
  setText: (text: string) => void;
  error: string | null;
  setError: (error: string | null) => void;
}) {
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const readFile = async (file: File) => {
    if (!/\.(txt|md|markdown|json)$/i.test(file.name) && !/^(text\/|application\/json)/.test(file.type)) {
      setError("Choose a .txt, .md or .json file.");
      return;
    }
    const content = await file.text();
    if (content.length > MAX_IMPORT_CHARS) {
      setError(`That file is too long: at most ${count.format(MAX_IMPORT_CHARS)} characters at a time.`);
      return;
    }
    setError(null);
    setText(content);
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void readFile(file);
  };

  return (
    <div className="flex flex-col gap-4 px-4 py-5 md:px-6">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cx(
          "relative rounded-lg transition-[box-shadow] duration-(--dur-fast)",
          dragging && "ring-2 ring-mark ring-offset-2 ring-offset-panel",
        )}
      >
        <label htmlFor={id} className="sr-only">
          Memory to import
        </label>
        <textarea
          id={id}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (error) setError(null);
          }}
          maxLength={MAX_IMPORT_CHARS}
          rows={12}
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : `${id}-hints`}
          placeholder="Paste what ChatGPT or Claude remembers about you, a Markdown list, or JSON"
          className="block min-h-56 w-full resize-y rounded-lg border border-line bg-raised px-3.5 py-3 text-sm leading-relaxed text-fg outline-none transition-[border-color] duration-(--dur-fast) placeholder:text-subtle hover:border-line-strong focus-visible:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-0 aria-invalid:border-danger md:min-h-72"
        />
        {dragging ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg bg-panel/90 text-sm font-medium text-fg">
            Drop to import
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button size="sm" onClick={() => fileRef.current?.click()} className="[@media(pointer:coarse)]:h-10">
          <FileArrowUp size={15} />
          Choose file
        </Button>
        <span className="text-xs text-subtle">.txt, .md or .json, or drop it above</span>
        {text ? (
          <span className="ml-auto text-xs text-subtle tabular-nums">
            {count.format(text.length)} characters
          </span>
        ) : null}
        <input
          ref={fileRef}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void readFile(file);
            e.target.value = "";
          }}
        />
      </div>

      {error ? (
        <p id={`${id}-error`} role="alert" className="flex items-start gap-2 text-sm text-danger">
          <WarningCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}

      <dl id={`${id}-hints`} className="mt-2 flex flex-col gap-1.5 border-t border-line pt-4 text-xs">
        {HINTS.map((hint) => (
          <div key={hint.app} className="flex gap-3">
            <dt className="w-16 shrink-0 font-medium text-muted">{hint.app}</dt>
            <dd className="text-subtle">{hint.where}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const selectClass =
  "h-8 w-full appearance-none rounded-md border border-line bg-raised pr-7 pl-2.5 text-sm text-fg outline-none transition-[border-color] duration-(--dur-fast) hover:border-line-strong focus-visible:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-0 [@media(pointer:coarse)]:h-10";

const CandidateRow = memo(function CandidateRow({
  row,
  position,
  suggestions,
  onChange,
}: {
  row: Row;
  position: number;
  suggestions: MemoryTagCount[];
  onChange: (index: number, patch: Partial<Row>) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const duplicate = duplicateText(row);
  const long = row.content.length > 220 || row.content.split("\n").length > 3;
  // A one-line entry is its own title; the section usually came along as a tag.
  const showContent = Boolean(row.content) && row.content.trim() !== row.title.trim();
  const section =
    row.section && !row.tags.includes(normalizeTags([row.section])[0] ?? "") ? row.section : null;
  return (
    <li
      className={cx(
        "grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2 border-b border-line px-4 py-3.5 md:px-6",
        "[contain-intrinsic-size:auto_150px] [content-visibility:auto]",
        !row.selected && "bg-[color-mix(in_oklab,var(--bg-base)_35%,transparent)]",
      )}
    >
      <span className="flex h-8 items-center [@media(pointer:coarse)]:h-10">
        <Checkbox
          checked={row.selected}
          disabled={row.empty}
          onCheckedChange={(checked) => onChange(row.index, { selected: checked === true })}
          aria-label={`Import #${position}: ${row.title || "Untitled"}`}
          className="relative [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-3"
        />
      </span>
      <div className={cx("flex min-w-0 flex-col gap-2", !row.selected && "opacity-70")}>
        <div className="flex min-w-0 items-center gap-2">
          <span aria-hidden className="w-6 shrink-0 text-xs text-subtle tabular-nums">
            {position}
          </span>
          <input
            value={row.title}
            onChange={(e) => onChange(row.index, { title: e.target.value })}
            maxLength={200}
            aria-label={`Title of #${position}`}
            placeholder="Title"
            className="h-8 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 text-sm font-medium text-fg outline-none transition-[border-color,background-color] duration-(--dur-fast) placeholder:text-subtle hover:border-line focus-visible:border-line-strong focus-visible:bg-raised focus-visible:outline-2 focus-visible:outline-offset-0 [@media(pointer:coarse)]:h-10"
          />
        </div>

        {duplicate || row.empty || row.tooLong || row.redacted || section ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-8 text-xs">
            {row.empty ? <span className="font-medium text-danger">Empty</span> : null}
            {duplicate ? <span className="font-medium text-fg">{duplicate}</span> : null}
            {row.tooLong ? <span className="font-medium text-fg">Long, will be shortened</span> : null}
            {row.redacted ? (
              <span className="inline-flex items-center gap-1 text-muted">
                <ShieldCheck size={12} weight="bold" aria-hidden />
                {row.redacted === 1 ? "1 secret removed" : `${row.redacted} secrets removed`}
              </span>
            ) : null}
            {section ? <span className="text-subtle">in “{section}”</span> : null}
          </p>
        ) : null}

        {showContent ? (
          <div className="pl-8">
            <p
              id={`${id}-content`}
              className={cx("text-sm break-words whitespace-pre-line text-muted", !open && "line-clamp-2")}
            >
              {row.content}
            </p>
            {long ? (
              <button
                type="button"
                aria-expanded={open}
                aria-controls={`${id}-content`}
                onClick={() => setOpen(!open)}
                className="mt-0.5 inline-flex h-7 items-center gap-1 rounded-sm text-xs text-subtle hover:text-fg [@media(pointer:coarse)]:h-9"
              >
                {open ? "Show less" : "Show all"}
                <CaretDown size={10} weight="bold" aria-hidden className={open ? "rotate-180" : undefined} />
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="grid gap-2 pl-8 sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:items-start">
          <span className="relative">
            <select
              value={row.kind ?? ""}
              onChange={(e) => onChange(row.index, { kind: (e.target.value || null) as MemoryKind | null })}
              aria-label={`Kind of #${position}`}
              className={selectClass}
            >
              <option value="">No kind</option>
              {MEMORY_KINDS.map((k) => (
                <option key={k} value={k}>
                  {kindLabel(k)}
                </option>
              ))}
            </select>
            <CaretDown
              size={12}
              aria-hidden
              className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-subtle"
            />
          </span>
          <TagEditor
            value={row.tags}
            onChange={(tags) => onChange(row.index, { tags })}
            suggestions={suggestions}
            label={`Tags of #${position}`}
          />
        </div>
      </div>
    </li>
  );
});

function ReviewStep({
  rows,
  preview,
  suggestions,
  onChange,
  onSelectAll,
}: {
  rows: Row[];
  preview: Preview;
  suggestions: MemoryTagCount[];
  onChange: (index: number, patch: Partial<Row>) => void;
  onSelectAll: (selected: boolean) => void;
}) {
  const selected = rows.filter((r) => r.selected).length;
  const selectable = rows.filter((r) => !r.empty).length;
  const flaggedCount = rows.filter(flagged).length;
  return (
    <>
      <div className="sticky top-0 z-10 flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-panel/95 px-4 py-2 backdrop-blur-sm md:px-6">
        <span className="flex h-8 items-center [@media(pointer:coarse)]:h-10">
          <Checkbox
            checked={selected > 0 && selected === selectable}
            onCheckedChange={(checked) => onSelectAll(checked === true)}
            aria-label={selected === selectable ? "Select none" : "Select all"}
            className="relative [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-3"
          />
        </span>
        <span className="text-sm text-fg tabular-nums" aria-live="polite">
          {selected} of {rows.length} selected
        </span>
        {flaggedCount ? (
          <span className="text-xs text-subtle">{flaggedCount} flagged and left out</span>
        ) : null}
        <span className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onSelectAll(true)}
            className="[@media(pointer:coarse)]:h-10"
          >
            All
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onSelectAll(false)}
            className="[@media(pointer:coarse)]:h-10"
          >
            None
          </Button>
        </span>
      </div>
      {preview.truncated ? (
        <p className="border-b border-line px-4 py-2.5 text-xs text-muted md:px-6">
          Found {preview.total}; the first {rows.length} are here. Import the rest afterwards.
        </p>
      ) : null}
      <ul aria-label="Entries to import">
        {rows.map((row, i) => (
          <CandidateRow
            key={row.index}
            row={row}
            position={i + 1}
            suggestions={suggestions}
            onChange={onChange}
          />
        ))}
      </ul>
    </>
  );
}

function DoneStep({ result, onMore, onClose }: { result: Result; onMore: () => void; onClose: () => void }) {
  const created = result.created.length;
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
      <CheckCircle size={48} weight="thin" aria-hidden className="text-success" />
      <h3 className="font-display mt-4 text-2xl text-fg" role="status">
        {created === 1 ? "1 entry imported" : `${created} entries imported`}
      </h3>
      {result.redacted || result.skipped.length ? (
        <p className="mt-2 text-sm text-muted">
          {[
            result.redacted
              ? `${result.redacted} ${result.redacted === 1 ? "secret" : "secrets"} removed`
              : "",
            result.skipped.length ? `${result.skipped.length} empty skipped` : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : null}
      <div className="mt-8 flex flex-wrap justify-center gap-2">
        <Button variant="primary" onClick={onClose}>
          Back to AI memory
        </Button>
        <Button variant="ghost" onClick={onMore}>
          Import more
        </Button>
      </div>
    </div>
  );
}

type Step = "paste" | "review" | "done";

/**
 * Import memory from another assistant: paste or drop it, review the candidates (flagged ones unchecked),
 * import the chosen ones. The pasted text survives going back, a failed preview and closing the sheet.
 */
export function MemoryImportSheet({
  open,
  onOpenChange,
  tagSuggestions,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tagSuggestions: MemoryTagCount[];
  onImported: () => void;
}) {
  const [step, setStep] = useState<Step>("paste");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [result, setResult] = useState<Result | null>(null);

  const reset = () => {
    setStep("paste");
    setText("");
    setError(null);
    setPreview(null);
    setRows([]);
    setResult(null);
  };

  const review = useMutation({
    mutationFn: () => client.notes.previewImport({ text }),
    onSuccess: (data) => {
      if (!data.candidates.length) {
        setError("Nothing to import was found in that text.");
        return;
      }
      setPreview(data);
      setRows(data.candidates.map((c) => ({ ...c, selected: !flagged(c) })));
      setStep("review");
    },
    onError: (failure) => setError(errorMessage(failure)),
  });

  const commit = useMutation({
    mutationFn: (chosen: Row[]) =>
      client.notes.commitImport({
        entries: chosen.map((r) => ({
          title: r.title.trim() || undefined,
          content: r.content,
          kind: r.kind,
          tags: r.tags,
        })),
      }),
    onSuccess: (data) => {
      setResult(data);
      setStep("done");
      onImported();
    },
  });

  const onChange = useCallback((index: number, patch: Partial<Row>) => {
    setRows((prev) => prev.map((r) => (r.index === index ? { ...r, ...patch } : r)));
  }, []);
  const onSelectAll = useCallback((selected: boolean) => {
    setRows((prev) => prev.map((r) => (r.empty ? r : { ...r, selected })));
  }, []);

  const chosen = useMemo(() => rows.filter((r) => r.selected && !r.empty), [rows]);

  const close = (next: boolean) => {
    onOpenChange(next);
    // A finished import starts fresh next time; unfinished work stays.
    if (!next && step === "done") reset();
  };

  return (
    <Sheet
      open={open}
      onOpenChange={close}
      title={step === "review" ? "Review import" : "Import memory"}
      icon={<DownloadSimple size={16} />}
      className="md:w-[min(46rem,calc(100vw-1rem))]!"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        {step === "paste" ? (
          <PasteStep text={text} setText={setText} error={error} setError={setError} />
        ) : step === "review" && preview ? (
          <ReviewStep
            rows={rows}
            preview={preview}
            suggestions={tagSuggestions}
            onChange={onChange}
            onSelectAll={onSelectAll}
          />
        ) : result ? (
          <DoneStep result={result} onMore={reset} onClose={() => close(false)} />
        ) : null}
      </div>

      {step === "done" ? null : (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-4 py-3 md:px-6">
          {step === "review" ? (
            <>
              <Button
                variant="ghost"
                onClick={() => setStep("paste")}
                className="[@media(pointer:coarse)]:h-10"
              >
                <ArrowLeft size={16} />
                Back
              </Button>
              {commit.isError ? (
                <p role="alert" className="text-sm text-danger">
                  {errorMessage(commit.error)}
                </p>
              ) : null}
              <Button
                variant="primary"
                className="ml-auto [@media(pointer:coarse)]:h-10"
                disabled={!chosen.length || commit.isPending}
                onClick={() => commit.mutate(chosen)}
              >
                {commit.isPending
                  ? "Importing…"
                  : chosen.length === 1
                    ? "Import 1 entry"
                    : `Import ${chosen.length} entries`}
              </Button>
            </>
          ) : (
            <>
              <span className="text-xs text-subtle">Nothing is saved before you review it</span>
              <Button
                variant="primary"
                className="ml-auto [@media(pointer:coarse)]:h-10"
                disabled={!text.trim() || review.isPending}
                onClick={() => {
                  setError(null);
                  review.mutate();
                }}
              >
                {review.isPending ? "Reading…" : "Review"}
              </Button>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}
