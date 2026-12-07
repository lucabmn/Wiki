import type { AppOutputs } from "@octavo/api";
import { markdownToTiptap } from "@octavo/core/markdown";
import { m } from "@octavo/i18n/messages";
import { FilePlus, type Icon, NotePencil, Sparkle } from "@phosphor-icons/react";
import { type ComponentType, useMemo } from "react";
import { ContentView } from "#/features/page/content-view.tsx";
import { PageDiff } from "./page-diff.tsx";

export type ProposalDetail = AppOutputs["proposals"]["get"];

export type ProposalRenderer = {
  /** Short kind label, e.g. "New page"; a function, so it is worded when it is shown. */
  label: () => string;
  icon: Icon;
  /** Where it lands, e.g. "Engineering › On-call rotation"; shown above the preview. */
  target?: (proposal: ProposalDetail) => string | null;
  Preview: ComponentType<{ proposal: ProposalDetail }>;
};

const registry = new Map<string, ProposalRenderer>();

/** Adds or replaces the Inbox renderer for one proposal kind (e.g. `mail.draft`). */
export function registerProposalRenderer(kind: string, renderer: ProposalRenderer): void {
  registry.set(kind, renderer);
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * A proposal's title in the reader's language. The server words it in English from the page's title
 * (`Edit "…"`, `New page "…"`); any other title was written by a person or an AI client and stays.
 */
export function proposalTitle({ kind, title }: { kind: string; title: string }): string {
  const created = kind === "page.create" ? /^New page "([\s\S]*)"$/.exec(title) : null;
  if (created) return m.inbox_proposal_title_create({ title: created[1] ?? "" });
  const edited = kind === "page.edit" ? /^Edit "([\s\S]*)"$/.exec(title) : null;
  if (edited) return m.inbox_proposal_title_edit({ title: edited[1] ?? "" });
  return title;
}

function FallbackPreview({ proposal }: { proposal: ProposalDetail }) {
  const entries = Object.entries(proposal.payload).filter(([, v]) => v !== null && v !== undefined);
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 rounded-lg border border-line bg-base p-4 text-sm">
      {entries.map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="text-muted">{key}</dt>
          <dd className="min-w-0 break-words whitespace-pre-wrap text-fg">
            {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const fallback: ProposalRenderer = { label: m.inbox_kind_other, icon: Sparkle, Preview: FallbackPreview };

export const rendererFor = (kind: string): ProposalRenderer => registry.get(kind) ?? fallback;

function NewPagePreview({ proposal }: { proposal: ProposalDetail }) {
  const markdown = text(proposal.preview.markdown) || text(proposal.payload.markdown);
  const doc = useMemo(() => markdownToTiptap(markdown), [markdown]);
  return (
    <article className="rounded-lg border border-line bg-base px-6 py-6 md:px-8">
      <h1 className="font-display mb-4 text-3xl text-fg">
        {text(proposal.payload.title) || m.common_untitled()}
      </h1>
      <ContentView doc={doc} anchors={false} />
    </article>
  );
}

function EditPreview({ proposal }: { proposal: ProposalDetail }) {
  const p = proposal.preview;
  return (
    <PageDiff
      before={text(p.before)}
      after={text(p.after)}
      titleBefore={text(p.titleBefore) || undefined}
      titleAfter={text(p.titleAfter) || undefined}
    />
  );
}

registerProposalRenderer("page.create", {
  label: m.inbox_kind_page_create,
  icon: FilePlus,
  target: (p) => [text(p.preview.spaceName), text(p.preview.parentTitle)].filter(Boolean).join(" › ") || null,
  Preview: NewPagePreview,
});

registerProposalRenderer("page.edit", {
  label: m.inbox_kind_page_edit,
  icon: NotePencil,
  target: (p) => [text(p.preview.spaceName), text(p.preview.pageTitle)].filter(Boolean).join(" › ") || null,
  Preview: EditPreview,
});
