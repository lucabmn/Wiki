import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { CaretUpDown } from "@phosphor-icons/react";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import {
  type Block,
  type DiffRow,
  diffMarkdown,
  diffStats,
  type Segment,
  withContext,
  type WordPart,
} from "./diff.ts";

const HEADING_SIZE: Record<number, string> = {
  1: "font-display text-2xl",
  2: "font-display text-xl",
  3: "text-md font-semibold",
};

/** One block in its reading style; `children` replaces the plain text (word diffs). */
function BlockLine({ block, children }: { block: Block; children?: ReactNode }) {
  const body = children ?? block.text;
  switch (block.kind) {
    case "heading":
      return <div className={cx("text-fg", HEADING_SIZE[block.level] ?? "font-semibold")}>{body}</div>;
    case "item":
    case "task":
      return (
        <div className="flex gap-2" style={{ paddingLeft: `${block.level * 1.25}rem` }}>
          <span aria-hidden className="w-4 shrink-0 text-right text-subtle tabular-nums">
            {block.kind === "task" ? (block.marker === "done" ? "☑" : "☐") : (block.marker ?? "•")}
          </span>
          <span className="min-w-0 whitespace-pre-wrap">{body}</span>
        </div>
      );
    case "quote":
      return <div className="border-l-2 border-line-strong pl-3 whitespace-pre-wrap text-muted">{body}</div>;
    case "code":
      return (
        <pre className="overflow-x-auto rounded-sm bg-raised px-3 py-2 font-mono text-sm whitespace-pre">
          {body}
        </pre>
      );
    case "row":
      return <div className="font-mono text-sm whitespace-pre-wrap">{body}</div>;
    case "rule":
      return <hr className="my-1 border-line" />;
    default:
      return <p className="whitespace-pre-wrap">{body}</p>;
  }
}

function Words({ parts }: { parts: WordPart[] }) {
  return (
    <>
      {parts.map((part, i) =>
        part.type === "same" ? (
          <Fragment key={i}>{part.text}</Fragment>
        ) : part.type === "del" ? (
          <del key={i} className="rounded-xs bg-danger-soft text-danger decoration-danger/60">
            {part.text}
          </del>
        ) : (
          <ins key={i} className="rounded-xs bg-success-soft text-success no-underline">
            {part.text}
          </ins>
        ),
      )}
    </>
  );
}

const ROW_TONE = {
  same: "border-transparent",
  add: "border-success bg-success-soft/50",
  del: "border-danger bg-danger-soft/40 text-muted line-through decoration-danger/50",
  change: "border-mark",
} as const;

// Read out before the block, for people who cannot see the colour.
const ROW_LABEL = {
  add: m.inbox_diff_row_added,
  del: m.inbox_diff_row_removed,
  change: m.inbox_diff_row_changed,
  same: undefined,
} as const;

function Row({ row }: { row: DiffRow }) {
  const label = ROW_LABEL[row.type];
  return (
    <div className={cx("relative border-l-2 py-1.5 pr-2 pl-4", ROW_TONE[row.type])}>
      {label ? <span className="sr-only">{label()} </span> : null}
      {row.type === "change" ? (
        <BlockLine block={row.after}>
          <Words parts={row.words} />
        </BlockLine>
      ) : (
        <BlockLine block={row.block} />
      )}
    </div>
  );
}

function Collapsed({ segment }: { segment: Segment }) {
  const [open, setOpen] = useState(false);
  if (open) return segment.rows.map((row, i) => <Row key={i} row={row} />);
  const n = segment.rows.length;
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="my-1 flex w-full items-center gap-2 rounded-sm px-4 py-1 text-left text-xs text-subtle hover:bg-hover hover:text-muted"
    >
      <CaretUpDown size={12} />
      {m.inbox_diff_unchanged({ count: n })}
    </button>
  );
}

/** Before/after of a page as one readable text: removed blocks struck, added ones marked, words highlighted. */
export function PageDiff({
  before,
  after,
  titleBefore,
  titleAfter,
}: {
  before: string;
  after: string;
  titleBefore?: string;
  titleAfter?: string;
}) {
  const [whole, setWhole] = useState(false);
  const rows = useMemo(() => diffMarkdown(before, after), [before, after]);
  const stats = diffStats(rows);
  const segments = useMemo(
    () => (whole ? [{ type: "rows" as const, rows }] : withContext(rows, 1)),
    [rows, whole],
  );
  const titleChanged = titleBefore !== undefined && titleAfter !== undefined && titleBefore !== titleAfter;
  const nothing = !titleChanged && !stats.added && !stats.removed && !stats.changed;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3 text-xs text-muted">
        {(
          [
            ["changed", m.inbox_diff_stat_changed, stats.changed, "bg-mark"],
            ["added", m.inbox_diff_stat_added, stats.added, "bg-success"],
            ["removed", m.inbox_diff_stat_removed, stats.removed, "bg-danger"],
          ] as const
        ).map(([key, label, n, dot]) =>
          n ? (
            <span key={key} className="flex items-center gap-1.5">
              <span aria-hidden className={cx("size-2 rounded-full", dot)} />
              {label({ count: n })}
            </span>
          ) : null,
        )}
        <button
          type="button"
          onClick={() => setWhole((v) => !v)}
          className="ml-auto rounded-sm px-1.5 py-0.5 hover:bg-hover hover:text-fg"
          aria-pressed={whole}
        >
          {whole ? m.inbox_diff_show_changes() : m.inbox_diff_show_whole()}
        </button>
      </div>
      <div className="rounded-lg border border-line bg-base py-2 text-base leading-relaxed text-fg">
        {titleChanged ? (
          <div className="border-l-2 border-mark py-1.5 pr-2 pl-4 font-display text-2xl">
            <del className="mr-2 text-muted decoration-danger/60">{titleBefore}</del>
            <ins className="no-underline">{titleAfter}</ins>
          </div>
        ) : null}
        {nothing ? <p className="px-4 py-2 text-sm text-muted">{m.inbox_diff_no_changes()}</p> : null}
        {segments.map((segment, i) =>
          segment.type === "collapsed" ? (
            <Collapsed key={`${whole}-${i}`} segment={segment} />
          ) : (
            segment.rows.map((row, k) => <Row key={`${i}-${k}`} row={row} />)
          ),
        )}
      </div>
    </div>
  );
}
