import { m } from "@octavo/i18n/messages";
import { Tabs } from "@octavo/ui/tabs";
import { FileText } from "@phosphor-icons/react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { attentionQuery, checkedQuery, overviewQuery, uncheckedQuery } from "./queries.ts";
import { ReviewMark } from "./page-knowledge.tsx";

type Row = { id: string; title: string; icon: string | null; meta: string; mark?: ReactNode };

function Rows({ rows, empty }: { rows: Row[]; empty: string }) {
  if (!rows.length) return <p className="py-6 text-sm text-muted">{empty}</p>;
  return (
    <ul className="divide-y divide-line border-b border-line">
      {rows.map((row) => (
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
  );
}

const meta = (...parts: (string | null)[]) => parts.filter(Boolean).join(" · ");

/** Which pages someone vouches for, which need another look, and which AI reads although nobody checked them. */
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
    <>
      <div className="mb-8">
        <p className="text-sm text-fg">{m.ai_knowledge_checked({ verified, pages })}</p>
        <div className="mt-2 h-1.5 overflow-hidden rounded-pill bg-active" aria-hidden>
          <div
            className="h-full rounded-pill bg-success"
            style={{ width: `${pages ? (verified / pages) * 100 : 0}%` }}
          />
        </div>
      </div>
      <Tabs
        defaultValue={attention.length ? "attention" : "unchecked"}
        items={[
          {
            value: "attention",
            label: m.ai_knowledge_attention(),
            content: <Rows rows={reviewed(attention)} empty={m.ai_knowledge_attention_empty()} />,
          },
          {
            value: "unchecked",
            label: m.ai_knowledge_unchecked(),
            content: (
              <Rows
                rows={unchecked.map((p) => ({
                  id: p.id,
                  title: p.title,
                  icon: p.icon,
                  meta: meta(p.spaceName, p.aiReads ? m.ai_knowledge_reads({ count: p.aiReads }) : null),
                }))}
                empty={m.ai_knowledge_unchecked_empty()}
              />
            ),
          },
          {
            value: "all",
            label: m.ai_knowledge_all(),
            content: (
              <Rows
                rows={reviewed(checked.filter((r) => r.state === "verified"))}
                empty={m.ai_knowledge_all_empty()}
              />
            ),
          },
        ]}
      />
    </>
  );
}
