import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { Badge, type BadgeTone } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { cx } from "@octavo/ui/cx";
import { EmptyState } from "@octavo/ui/empty-state";
import { Skeleton } from "@octavo/ui/skeleton";
import { toast } from "@octavo/ui/toast";
import { ArrowLeft, ArrowSquareOut, Check, Robot, Warning, X } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { createElement, Suspense } from "react";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { errorMessage, reasonMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { NoticeList } from "./notices.tsx";
import { type ProposalDetail, proposalTitle, rendererFor } from "./preview-registry.tsx";

export type InboxTab = "waiting" | "done";
type Item = AppOutputs["proposals"]["list"][number];

export const inboxListQuery = (tab: InboxTab) =>
  orpc.proposals.list.queryOptions({ input: { status: tab === "done" ? "done" : "pending" } });
export const proposalQuery = (id: string) => orpc.proposals.get.queryOptions({ input: { id } });

const STATUS: Record<Item["status"], { label: () => string; tone: BadgeTone }> = {
  pending: { label: m.inbox_status_pending, tone: "mark" },
  approved: { label: m.inbox_status_approved, tone: "success" },
  applied: { label: m.inbox_status_applied, tone: "success" },
  rejected: { label: m.inbox_status_rejected, tone: "neutral" },
  failed: { label: m.inbox_status_failed, tone: "danger" },
};

function SourceLine({ item, className }: { item: Item; className?: string }) {
  const renderer = rendererFor(item.kind);
  return (
    <span className={cx("flex min-w-0 items-center gap-1.5 text-xs text-muted", className)}>
      {createElement(renderer.icon, { size: 14, className: "shrink-0" })}
      <span className="truncate">
        {renderer.label()}
        {item.sourceLabel ? ` · ${item.sourceLabel}` : ""}
      </span>
    </span>
  );
}

function TabLink({ tab, current, count }: { tab: InboxTab; current: InboxTab; count?: number }) {
  const active = tab === current;
  return (
    <Link
      to="/inbox"
      search={tab === "done" ? { tab } : {}}
      aria-current={active ? "page" : undefined}
      className={cx(
        "relative flex h-9 items-center gap-1.5 text-sm font-medium transition-colors duration-(--dur-fast)",
        active ? "text-fg" : "text-muted hover:text-fg",
      )}
    >
      {tab === "done" ? m.inbox_tab_done() : m.inbox_tab_waiting()}
      {count ? <span className="text-xs text-subtle tabular-nums">{count}</span> : null}
      {active ? <span aria-hidden className="absolute right-0 bottom-[-1px] left-0 h-0.5 bg-mark" /> : null}
    </Link>
  );
}

function ProposalList({
  tab,
  items,
  selectedId,
  explicit,
}: {
  tab: InboxTab;
  items: Item[];
  selectedId?: string;
  /** The selection came from the URL; otherwise it only shows on wide screens, where the detail is open. */
  explicit: boolean;
}) {
  if (!items.length) {
    return (
      <p className="px-5 py-10 text-center text-sm text-muted md:hidden">
        {tab === "done" ? m.inbox_list_empty_done() : m.inbox_list_empty_waiting()}
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-px p-2">
      {items.map((item) => {
        const active = item.id === selectedId;
        return (
          <li key={item.id}>
            <Link
              to="/inbox"
              search={{ ...(tab === "done" ? { tab } : {}), id: item.id }}
              aria-current={active ? "true" : undefined}
              className={cx(
                "relative flex flex-col gap-1 rounded-md px-3 py-2.5 transition-colors duration-(--dur-fast) hover:bg-hover",
                active && (explicit ? "bg-hover" : "md:bg-hover"),
              )}
            >
              {active ? (
                <span
                  aria-hidden
                  className={cx(
                    "absolute top-3 bottom-3 -left-2 w-[3px] rounded-r-sm bg-mark",
                    !explicit && "hidden md:block",
                  )}
                />
              ) : null}
              <span className="flex items-center gap-2">
                <SourceLine item={item} className="flex-1" />
                <TimeAgo date={item.decidedAt ?? item.createdAt} className="shrink-0 text-xs text-subtle" />
              </span>
              <span className="line-clamp-2 text-sm font-medium text-fg">{proposalTitle(item)}</span>
              {tab === "done" ? (
                <Badge tone={STATUS[item.status].tone} className="self-start">
                  {STATUS[item.status].label()}
                </Badge>
              ) : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function DetailSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-5 py-10 md:px-10">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-9 w-3/4" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="mt-6 h-64 w-full" />
    </div>
  );
}

function Outcome({ proposal }: { proposal: ProposalDetail }) {
  const status = STATUS[proposal.status];
  const pageId = typeof proposal.result?.pageId === "string" ? proposal.result.pageId : null;
  return (
    <div
      className={cx(
        "flex flex-wrap items-center gap-3 rounded-md border px-4 py-3 text-sm",
        proposal.status === "failed" ? "border-danger/40 bg-danger-soft" : "border-line bg-raised",
      )}
    >
      <Badge tone={status.tone}>{status.label()}</Badge>
      {proposal.decidedAt ? (
        <span className="text-muted">
          <TimeAgo date={proposal.decidedAt} />
        </span>
      ) : null}
      {proposal.error ? <span className="basis-full text-fg">{failureText(proposal)}</span> : null}
      {pageId && proposal.status === "applied" ? (
        <Link
          to="/pages/$pageId"
          params={{ pageId }}
          className="ml-auto flex items-center gap-1.5 font-medium text-fg hover:underline"
        >
          {m.inbox_proposal_open_page()}
          <ArrowSquareOut size={14} />
        </Link>
      ) : null}
    </div>
  );
}

/** Why applying failed, in the reader's language: the stored `error` is the server's English text. */
function failureText(proposal: Pick<ProposalDetail, "result" | "error">) {
  if (proposal.result?.reason === "proposal.base_outdated") return m.inbox_proposal_error_outdated();
  return reasonMessage(proposal.result) ?? proposal.error ?? undefined;
}

function ProposalPane({ id, onDecided }: { id: string; onDecided: (id: string) => void }) {
  const queryClient = useQueryClient();
  const { data: proposal } = useSuspenseQuery(proposalQuery(id));
  const renderer = rendererFor(proposal.kind);
  const target = renderer.target?.(proposal) ?? null;
  const pending = proposal.status === "pending";

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.proposals.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.page.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.space.key() }),
    ]);

  const decide = useMutation({
    mutationFn: (decision: "approve" | "reject") =>
      decision === "approve" ? client.proposals.approve({ id }) : client.proposals.reject({ id }),
    onSuccess: (result) => {
      if (result.status === "failed") {
        toast.add({
          title: m.inbox_proposal_toast_failed(),
          description: failureText(result),
          type: "error",
        });
      } else {
        toast.add({
          title:
            result.status === "rejected"
              ? m.inbox_proposal_toast_rejected()
              : m.inbox_proposal_toast_approved(),
          description: proposalTitle(result),
        });
      }
      onDecided(id);
    },
    onError: (error) =>
      toast.add({
        title: m.inbox_proposal_toast_not_saved(),
        description: errorMessage(error),
        type: "error",
      }),
    onSettled: refresh,
  });

  return (
    <div className="flex min-h-full flex-col">
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-5 pt-6 pb-10 md:px-10 md:pt-10">
        <Link
          to="/inbox"
          search={pending ? {} : { tab: "done" }}
          className="flex items-center gap-1.5 self-start text-sm text-muted hover:text-fg md:hidden"
        >
          <ArrowLeft size={14} />
          {m.nav_inbox()}
        </Link>
        <header className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <span className="flex items-center gap-1.5">
              {createElement(renderer.icon, { size: 14 })}
              {renderer.label()}
            </span>
            {proposal.sourceLabel ? (
              <span className="flex items-center gap-1.5">
                <Robot size={14} />
                {proposal.sourceLabel}
              </span>
            ) : null}
            <TimeAgo date={proposal.createdAt} />
          </div>
          <h2 className="font-display text-2xl text-fg">{proposalTitle(proposal)}</h2>
          {proposal.summary ? <p className="text-base text-muted">{proposal.summary}</p> : null}
          {target ? <p className="text-sm text-subtle">{target}</p> : null}
        </header>

        {pending && proposal.outdated ? (
          <p className="flex items-start gap-2 rounded-md border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-fg">
            <Warning size={16} className="mt-0.5 shrink-0 text-danger" />
            {m.inbox_proposal_outdated()}
          </p>
        ) : null}
        {!pending ? <Outcome proposal={proposal} /> : null}

        <renderer.Preview proposal={proposal} />
      </div>

      {pending ? (
        <div className="sticky bottom-0 border-t border-line bg-panel/95 backdrop-blur-sm">
          <div className="mx-auto flex w-full max-w-3xl items-center justify-end gap-2 px-5 py-3 md:px-10">
            <Button variant="ghost" disabled={decide.isPending} onClick={() => decide.mutate("reject")}>
              <X size={16} />
              {m.inbox_proposal_reject()}
            </Button>
            <Button variant="primary" disabled={decide.isPending} onClick={() => decide.mutate("approve")}>
              <Check size={16} />
              {m.inbox_proposal_approve()}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function InboxScreen({ tab, id }: { tab: InboxTab; id?: string }) {
  const navigate = useNavigate();
  const { data: items } = useSuspenseQuery(inboxListQuery(tab));
  const { data: count } = useQuery(orpc.proposals.count.queryOptions());
  // Wide screens open the first item; phones show the list until one is picked.
  const selectedId = id ?? items[0]?.id;

  const afterDecision = (decidedId: string) => {
    if (tab !== "waiting") return;
    const rest = items.filter((p) => p.id !== decidedId);
    const index = items.findIndex((p) => p.id === decidedId);
    const next = rest[Math.min(Math.max(index, 0), rest.length - 1)];
    void navigate({ to: "/inbox", search: next ? { id: next.id } : {}, replace: true });
  };

  return (
    <>
      <TopBar crumbs={[{ label: m.nav_inbox() }]} quietTitle rule />
      <div className="flex min-h-0 flex-1">
        <section
          aria-label={m.inbox_list_aria()}
          className={cx(
            "flex w-full flex-col md:w-[340px] md:shrink-0 md:border-r md:border-line",
            id && "hidden md:flex",
          )}
        >
          <div className="px-5 pt-6 md:pt-10">
            <h1 className="font-display text-3xl text-fg">{m.nav_inbox()}</h1>
            <nav aria-label={m.nav_inbox()} className="mt-5 flex gap-5 border-b border-line">
              <TabLink tab="waiting" current={tab} count={count?.pending} />
              <TabLink tab="done" current={tab} />
            </nav>
          </div>
          {tab === "waiting" ? <NoticeList /> : null}
          <ProposalList tab={tab} items={items} selectedId={selectedId} explicit={Boolean(id)} />
        </section>
        <section
          aria-label={m.inbox_detail_aria()}
          className={cx("min-w-0 flex-1", !id && "hidden md:block")}
        >
          {selectedId ? (
            <Suspense fallback={<DetailSkeleton />}>
              <ProposalPane key={selectedId} id={selectedId} onDecided={afterDecision} />
            </Suspense>
          ) : (
            <EmptyState
              className="py-24"
              title={tab === "done" ? m.inbox_list_empty_done() : m.inbox_empty_caught_up()}
            />
          )}
        </section>
      </div>
    </>
  );
}
