import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { Badge, type BadgeTone } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { toast } from "@octavo/ui/toast";
import { ArrowClockwise } from "@phosphor-icons/react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { SettingsPage, SettingsSection } from "#/features/settings/settings-page.tsx";
import { errorMessage } from "#/lib/errors.ts";
import { formatNumber, numberFormat, timeAgo } from "#/lib/format.ts";
import { client, orpc } from "#/lib/orpc.ts";

type Status = AppOutputs["search"]["status"];

const STATE: Record<Status["state"], { label: () => string; tone: BadgeTone; text?: () => string }> = {
  ready: { label: m.search_settings_state_ready, tone: "success" },
  loading: {
    label: m.search_settings_state_loading,
    tone: "neutral",
    text: m.search_settings_state_loading_text,
  },
  degraded: {
    label: m.search_settings_state_degraded,
    tone: "danger",
    text: m.search_settings_state_degraded_text,
  },
  disabled: {
    label: m.search_settings_state_disabled,
    tone: "neutral",
    text: () => m.search_settings_state_disabled_text({ setting: "EMBEDDING_PROVIDER=none" }),
  },
};

const PROVIDER: Record<string, () => string> = {
  local: m.search_settings_provider_local,
  openai: m.search_settings_provider_openai,
  none: m.search_settings_provider_none,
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
        title: m.search_settings_toast_reindex_started(),
        description: m.search_settings_toast_reindex_queued({ count: queued }),
      });
      void queryClient.invalidateQueries({ queryKey: orpc.search.status.key() });
    },
    onError: (error) =>
      toast.add({
        title: m.search_settings_toast_reindex_failed(),
        description: errorMessage(error),
        type: "error",
      }),
  });

  const { total, indexed, pending, failed } = status.pages;
  const { lastError } = status;
  const percent = total ? Math.round((Math.min(indexed, total) / total) * 100) : 100;
  const provider = PROVIDER[status.provider]?.() ?? status.provider;

  return (
    <SettingsPage title={m.search_settings_title()}>
      <SettingsSection title={m.search_settings_meaning_title()} description={state.text?.()}>
        <dl className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-6 gap-y-3 text-sm">
          <Row term={m.search_settings_row_status()}>
            <Badge tone={state.tone}>{state.label()}</Badge>
          </Row>
          <Row term={m.search_settings_row_model()}>
            {status.model ? (
              <>
                <span className="text-fg">{status.model}</span>
                <span className="block text-xs text-muted">
                  {status.dimensions
                    ? m.search_settings_model_detail({
                        provider,
                        dimensions: formatNumber(status.dimensions),
                      })
                    : provider}
                </span>
              </>
            ) : (
              <span className="text-muted">{m.search_settings_model_none()}</span>
            )}
          </Row>
          {status.error ? (
            <Row term={m.search_settings_row_problem()}>
              <span className="text-danger">{status.error}</span>
            </Row>
          ) : null}
        </dl>
      </SettingsSection>

      <SettingsSection title={m.search_settings_index_title()}>
        <div className="flex items-baseline justify-between gap-4 text-sm">
          <span className="text-fg">
            {m.search_settings_indexed({
              indexed: formatNumber(indexed),
              total: formatNumber(total),
              count: total,
            })}
          </span>
          <span className="text-xs text-muted">
            {numberFormat({ style: "percent" }).format(percent / 100)}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={m.search_settings_progress_aria()}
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
          <Stat label={m.search_settings_stat_passages()} value={status.chunks} />
          <Stat
            label={m.search_settings_stat_embedded()}
            value={status.embeddedChunks}
            hint={m.search_settings_stat_embedded_hint()}
          />
          <Stat label={m.search_settings_stat_waiting()} value={pending} />
          <Stat label={m.search_settings_stat_failed()} value={failed} tone={failed ? "danger" : undefined} />
        </dl>
        {indexed < total ? (
          <p className="mt-4 text-xs text-muted">{m.search_settings_empty_pages()}</p>
        ) : null}
      </SettingsSection>

      {lastError ? (
        <SettingsSection
          title={m.search_settings_last_problem_title()}
          description={m.search_settings_last_problem_description()}
        >
          <div className="rounded-md border border-line bg-raised p-3 text-sm">
            <p className="text-fg">
              <ParaglideMessage
                message={m.search_settings_last_problem_where}
                inputs={{
                  title: lastError.pageTitle || m.common_untitled(),
                  when: timeAgo(lastError.at),
                }}
                markup={{
                  link: ({ children }) => (
                    <Link
                      to="/pages/$pageId"
                      params={{ pageId: lastError.pageId }}
                      className="font-medium underline decoration-line-strong underline-offset-2 hover:decoration-fg"
                    >
                      {children}
                    </Link>
                  ),
                  when: ({ children }) => <span className="text-muted">{children}</span>,
                }}
              />
            </p>
            <p className="mt-1.5 font-mono text-xs break-words text-danger">{lastError.message}</p>
          </div>
        </SettingsSection>
      ) : null}

      <SettingsSection
        title={m.search_settings_reindex_title()}
        description={m.search_settings_reindex_description()}
      >
        {isAdmin ? (
          <Button onClick={() => reindex.mutate()} disabled={reindex.isPending}>
            <ArrowClockwise
              size={16}
              className={reindex.isPending ? "animate-spin motion-reduce:animate-none" : undefined}
            />
            {reindex.isPending ? m.search_settings_reindex_starting() : m.search_settings_reindex()}
          </Button>
        ) : (
          <p className="text-sm text-muted">{m.search_settings_reindex_admins_only()}</p>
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
        {formatNumber(value)}
      </dd>
    </div>
  );
}
