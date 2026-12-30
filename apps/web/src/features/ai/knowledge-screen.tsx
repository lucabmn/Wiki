import { m } from "@octavo/i18n/messages";
import { FileText } from "@phosphor-icons/react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useState } from "react";
import { GapsSection } from "./gaps-section.tsx";
import { attentionQuery, checkedQuery, overviewQuery, uncheckedQuery } from "./queries.ts";
import { ReviewMark } from "./page-knowledge.tsx";

type Row = { id: string; title: string; icon: string | null; meta: string; mark?: ReactNode };

/** Rows shown before "Show all". */
const FIRST = 5;

/** A titled list of pages; nothing while it is empty. */
function PageSection({
  title,
  rows,
  collapsed = false,
}: {
  title: string;
  rows: Row[];
  collapsed?: boolean;
}) {
  const id = useId();
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  const first = collapsed ? 0 : FIRST;
  const shown = all ? rows : rows.slice(0, first);
  return (
    <section aria-labelledby={id}>
      <div className="flex items-baseline justify-between gap-4 border-b border-line pb-3">
        <h2 id={id} className="text-md font-semibold text-fg">
          {title} <span className="ml-1 text-sm font-normal text-subtle tabular-nums">{rows.length}</span>
        </h2>
        {rows.length > first ? (
          <button
            type="button"
            aria-expanded={all}
            onClick={() => setAll(!all)}
            className="rounded-sm text-sm text-muted hover:text-fg [@media(pointer:coarse)]:h-10"
          >
            {all ? m.ai_knowledge_show_less() : m.ai_knowledge_show_all()}
          </button>
        ) : null}
      </div>
      {shown.length ? (
        <ul className="divide-y divide-line border-b border-line">
          {shown.map((row) => (
            <li key={row.id}>
              <Link
                to="/pages/$pageId"
                params={{ pageId: row.id }}
                className="-mx-2 flex items-center gap-3 rounded-md px-2 py-3 transition-colors duration-(--dur-fast) hover:bg-hover"
              >
                <span aria-hidden className="flex size-5 shrink-0 items-center justify-center text-subtle">
                  {row.icon ?? <FileText size={18} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-fg">
                    {row.title || m.common_untitled()}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-subtle">{row.meta}</span>
                </span>
                {row.mark}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

const meta = (...parts: (string | null)[]) => parts.filter(Boolean).join(" · ");

/** What AI can rely on and what is missing: open questions first, then pages to check, then checked ones. */
export function KnowledgeScreen() {
  const { data: overview } = useSuspenseQuery(overviewQuery);
  const { data: attention } = useSuspenseQuery(attentionQuery);
  const { data: checked } = useSuspenseQuery(checkedQuery);
  const { data: unchecked } = useSuspenseQuery(uncheckedQuery);
  const { pages, verified } = overview.reviews;
  const reviewed = (rows: typeof checked): Row[] =>
    rows.map((r) => ({
      id: r.id,
      title: r.title,
      icon: r.icon,
      meta: meta(r.spaceName, r.ownerName),
      mark: <ReviewMark state={r.state} />,
    }));
  return (
    <div className="flex flex-col gap-12">
      <div>
        <p className="text-sm text-fg">{m.ai_knowledge_checked({ verified, pages })}</p>
        <div className="mt-2 h-1.5 overflow-hidden rounded-pill bg-active" aria-hidden>
          <div
            className="h-full rounded-pill bg-success"
            style={{ width: `${pages ? (verified / pages) * 100 : 0}%` }}
          />
        </div>
      </div>
      {overview.canManage ? <GapsSection /> : null}
      <PageSection title={m.ai_knowledge_attention()} rows={reviewed(attention)} />
      <PageSection
        title={m.ai_knowledge_unchecked()}
        rows={unchecked.map((p) => ({
          id: p.id,
          title: p.title,
          icon: p.icon,
          meta: meta(p.spaceName, p.aiReads ? m.ai_knowledge_reads({ count: p.aiReads }) : null),
        }))}
      />
      <PageSection
        title={m.ai_knowledge_all()}
        rows={reviewed(checked.filter((r) => r.state === "verified"))}
        collapsed
      />
    </div>
  );
}
