import { isMemoryKind } from "@octavo/core/memory-kinds";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Sheet } from "@octavo/ui/sheet";
import { Skeleton } from "@octavo/ui/skeleton";
import { Eye, EyeSlash } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { CopyButton } from "#/features/integrations/copy.tsx";
import { numberFormat } from "#/lib/format.ts";
import { KindIcon } from "./memory-kinds.tsx";
import { memoryIndexQuery } from "./memory-params.ts";

/** `- [kind] Title (id: …, 3d ago via Claude, ~120 tokens): first line`, see renderMemoryIndex in core. */
const LINE = /^(- (?:→ )?)(?:\[(\w+)\] )?(.*?) (\(id: [^)]*?~\d+ tokens\))(: .*)?$/;

const compact = () => numberFormat({ notation: "compact", maximumFractionDigits: 1 });

/** One line of the index, exactly as written, with its parts set apart quietly. */
function IndexLine({ line }: { line: string }) {
  const match = LINE.exec(line);
  if (!match) return <p className="text-muted">{line}</p>;
  const [, bullet, kind, title, meta, rest] = match;
  return (
    <p className="pl-[2ch] -indent-[2ch]">
      <span className="text-subtle">{bullet}</span>
      {kind ? (
        <span className="whitespace-nowrap">
          {isMemoryKind(kind) ? (
            <KindIcon kind={kind} size={12} className="mr-[0.5ch] inline -translate-y-px" />
          ) : null}
          <span className="text-muted">[{kind}]</span>{" "}
        </span>
      ) : null}
      <span className="font-semibold text-fg">{title}</span> <span className="text-subtle">{meta}</span>
      {rest ? <span className="text-muted">{rest}</span> : null}
    </p>
  );
}

/** The memory index exactly as an AI client receives it at the start of a conversation. */
export function MemoryIndexSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const index = useQuery({ ...memoryIndexQuery, enabled: open });
  const data = index.data;
  // With memory off or not turned on, AI clients get no entry at all.
  const off = data ? !data.memoryEnabled : false;
  const [intro, ...lines] = data?.text.split("\n") ?? [];
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={m.notes_index_title()}
      icon={<Eye size={16} />}
      className="md:w-[min(46rem,calc(100vw-1rem))]!"
    >
      <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2 text-xs text-muted">
        {data && off ? (
          <span>{m.notes_index_off()}</span>
        ) : data ? (
          <>
            <span>{m.notes_entries_count({ count: data.total })}</span>
            <span aria-hidden className="text-line-strong">
              ·
            </span>
            <span title={m.notes_index_tokens_exact({ count: data.tokens })}>
              {m.notes_index_tokens_approx({ tokens: compact().format(data.tokens) })}
            </span>
            <CopyButton value={data.text} label={m.notes_index_copy()} className="ml-auto" />
          </>
        ) : (
          <Skeleton className="h-3 w-40" />
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {data && off ? (
          <div className="flex flex-col items-center px-6 py-20 text-center">
            <EyeSlash size={48} weight="thin" aria-hidden className="text-line-strong" />
            <p className="font-display mt-4 text-xl text-fg">{m.notes_index_off_title()}</p>
          </div>
        ) : data ? (
          <div
            role="document"
            aria-label={m.notes_index_aria()}
            className="flex flex-col gap-2 px-4 py-4 font-mono text-xs leading-relaxed break-words md:px-6 md:py-5"
          >
            <p className="mb-2 text-muted">{intro}</p>
            {/* Every entry line carries its id, so the text is a stable key. */}
            {lines.map((line) => (
              <IndexLine key={line} line={line} />
            ))}
          </div>
        ) : index.isError ? (
          <div className="flex flex-col items-start gap-3 px-4 py-6 text-sm text-muted md:px-6">
            {m.notes_load_failed()}
            <Button size="sm" onClick={() => void index.refetch()}>
              {m.common_try_again()}
            </Button>
          </div>
        ) : (
          <div aria-hidden className="flex flex-col gap-3 px-4 py-5 md:px-6">
            <Skeleton className="h-3 w-11/12" />
            <Skeleton className="mb-3 h-3 w-2/3" />
            {["w-5/6", "w-3/4", "w-11/12", "w-2/3", "w-4/5", "w-3/5"].map((w) => (
              <Skeleton key={w} className={`h-3 ${w}`} />
            ))}
          </div>
        )}
      </div>
    </Sheet>
  );
}
