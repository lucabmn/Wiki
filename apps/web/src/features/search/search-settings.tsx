import type { AppOutputs } from "@octavo/api";
import { Badge, type BadgeTone } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { toast } from "@octavo/ui/toast";
import { ArrowClockwise } from "@phosphor-icons/react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { errorMessage } from "#/components/shell/network-status.tsx";
import { SettingsPage, SettingsSection } from "#/features/settings/settings-page.tsx";
import { timeAgo } from "#/lib/format.ts";
import { client, orpc } from "#/lib/orpc.ts";

type Status = AppOutputs["search"]["status"];

const STATE: Record<Status["state"], { label: string; tone: BadgeTone; text?: string }> = {
  ready: { label: "On", tone: "success" },
  loading: { label: "Starting", tone: "neutral", text: "Keywords only until the model has loaded." },
  degraded: {
    label: "Unavailable",
    tone: "danger",
    text: "Keywords only. Fix the problem below and restart Octavo.",
  },
  disabled: { label: "Off", tone: "neutral", text: "Keywords only (EMBEDDING_PROVIDER=none)." },
};

const PROVIDER: Record<string, string> = {
  local: "Built-in model, runs on this server",
  openai: "OpenAI-compatible API",
  none: "None",
};

/** Re-check often while work is pending so the numbers move; otherwise rarely. */
const statusQuery = () =>
  orpc.search.status.queryOptions({
    refetchInterval: (query) => {
      const data = query.state.data;
      return data && (data.pages.pending > 0 || data.state === "loading") ? 2_000 : 30_000;
    },
  });

export function SearchSettings() {
  const { data: status } = useSuspenseQuery(statusQuery());
  const { data: workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions());
  const isAdmin = workspace.role === "owner" || workspace.role === "admin";
  const queryClient = useQueryClient();
  const state = STATE[status.state];

  const reindex = useMutation({
    mutationFn: () => client.search.reindex(),
    onSuccess: ({ queued }) => {
      toast.add({
        title: "Re-indexing started",
        description: `${queued} ${queued === 1 ? "page" : "pages"} queued`,
      });
      void queryClient.invalidateQueries({ queryKey: orpc.search.status.key() });
    },
    onError: (error) =>
      toast.add({ title: "Could not start re-indexing", description: errorMessage(error), type: "error" }),
  });

  const { total, indexed, pending, failed } = status.pages;
  const percent = total ? Math.round((Math.min(indexed, total) / total) * 100) : 100;

  return (
    <SettingsPage title="Search index">
      <SettingsSection title="Search by meaning" description={state.text}>
        <dl className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-6 gap-y-3 text-sm">
          <Row term="Status">
            <Badge tone={state.tone}>{state.label}</Badge>
          </Row>
          <Row term="Language model">
            {status.model ? (
              <>
                <span className="text-fg">{status.model}</span>
                <span className="block text-xs text-muted">
                  {PROVIDER[status.provider] ?? status.provider}
                  {status.dimensions ? `, ${status.dimensions} dimensions` : ""}
                </span>
              </>
            ) : (
              <span className="text-muted">None</span>
            )}
          </Row>
          {status.error ? (
            <Row term="Problem">
              <span className="text-danger">{status.error}</span>
            </Row>
          ) : null}
        </dl>
      </SettingsSection>

      <SettingsSection title="Index">
        <div className="flex items-baseline justify-between gap-4 text-sm">
          <span className="text-fg">
            {indexed} of {total} {total === 1 ? "page" : "pages"} indexed
          </span>
          <span className="text-xs text-muted">{percent}%</span>
        </div>
        <div
          role="progressbar"
          aria-label="Pages indexed"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="mt-2 h-1.5 overflow-hidden rounded-pill bg-active"
        >
          <div
            className="h-full rounded-pill bg-fg transition-[width] duration-(--dur-slow) ease-out"
            style={{ width: `${percent}%` }}
          />
        </div>
        <dl className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Passages" value={status.chunks} />
          <Stat
            label="With meaning"
            value={status.embeddedChunks}
            hint="Passages the language model has read"
          />
          <Stat label="Waiting" value={pending} />
          <Stat label="Failed" value={failed} tone={failed ? "danger" : undefined} />
        </dl>
        {indexed < total ? (
          <p className="mt-4 text-xs text-muted">Empty pages are found by their title.</p>
        ) : null}
      </SettingsSection>

      {status.lastError ? (
        <SettingsSection title="Last problem" description="Octavo retries it on its own.">
          <div className="rounded-md border border-line bg-raised p-3 text-sm">
            <p className="text-fg">
              <Link
                to="/pages/$pageId"
                params={{ pageId: status.lastError.pageId }}
                className="font-medium underline decoration-line-strong underline-offset-2 hover:decoration-fg"
              >
                {status.lastError.pageTitle || "Untitled"}
              </Link>
              <span className="text-muted">, {timeAgo(status.lastError.at)}</span>
            </p>
            <p className="mt-1.5 font-mono text-xs break-words text-danger">{status.lastError.message}</p>
          </div>
        </SettingsSection>
      ) : null}

      <SettingsSection
        title="Re-index the workspace"
        description="Use after changing the model. Search keeps working."
      >
        {isAdmin ? (
          <Button onClick={() => reindex.mutate()} disabled={reindex.isPending}>
            <ArrowClockwise
              size={16}
              className={reindex.isPending ? "animate-spin motion-reduce:animate-none" : undefined}
            />
            {reindex.isPending ? "Starting…" : "Re-index"}
          </Button>
        ) : (
          <p className="text-sm text-muted">Only owners and admins can re-index.</p>
        )}
      </SettingsSection>
    </SettingsPage>
  );
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{term}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: number;
  hint?: string;
  tone?: "danger";
}) {
  return (
    <div className="border-l border-line pl-3" title={hint}>
      <dt className="text-xs text-muted">{label}</dt>
      <dd
        className={`mt-0.5 text-lg font-medium tabular-nums ${tone === "danger" ? "text-danger" : "text-fg"}`}
      >
        {value.toLocaleString("en")}
      </dd>
    </div>
  );
}
