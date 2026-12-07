import type { AppOutputs } from "@octavo/api";
import { markdownToTiptap } from "@octavo/core/markdown";
import { FilePlus, type Icon, NotePencil, Sparkle } from "@phosphor-icons/react";
import { type ComponentType, useMemo } from "react";
import { ContentView } from "#/features/page/content-view.tsx";
import { PageDiff } from "./page-diff.tsx";

export type ProposalDetail = AppOutputs["proposals"]["get"];

export type ProposalRenderer = {
  /** Short kind label, e.g. "New page". */
  label: string;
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

const fallback: ProposalRenderer = { label: "Proposal", icon: Sparkle, Preview: FallbackPreview };

export const rendererFor = (kind: string): ProposalRenderer => registry.get(kind) ?? fallback;

function NewPagePreview({ proposal }: { proposal: ProposalDetail }) {
  const markdown = text(proposal.preview.markdown) || text(proposal.payload.markdown);
  const doc = useMemo(() => markdownToTiptap(markdown), [markdown]);
  return (
    <article className="rounded-lg border border-line bg-base px-6 py-6 md:px-8">
      <h1 className="font-display mb-4 text-3xl text-fg">{text(proposal.payload.title) || "Untitled"}</h1>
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
  label: "New page",
  icon: FilePlus,
  target: (p) => [text(p.preview.spaceName), text(p.preview.parentTitle)].filter(Boolean).join(" › ") || null,
  Preview: NewPagePreview,
});

registerProposalRenderer("page.edit", {
  label: "Page edit",
  icon: NotePencil,
  target: (p) => [text(p.preview.spaceName), text(p.preview.pageTitle)].filter(Boolean).join(" › ") || null,
  Preview: EditPreview,
});
