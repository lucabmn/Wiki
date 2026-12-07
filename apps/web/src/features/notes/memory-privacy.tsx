import { ParaglideMessage } from "@inlang/paraglide-js-react";
import {
  ERASE_ALL_CONFIRMATION,
  MEMORY_RETENTION_MONTHS,
  type MemoryAccessAction,
} from "@octavo/core/memory-options";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { cx } from "@octavo/ui/cx";
import { Dialog } from "@octavo/ui/dialog";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { Skeleton } from "@octavo/ui/skeleton";
import { toast } from "@octavo/ui/toast";
import { DownloadSimple } from "@phosphor-icons/react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { Setting } from "#/features/integrations/integrations-settings.tsx";
import { SettingsSection } from "#/features/settings/settings-page.tsx";
import { errorMessage } from "#/lib/errors.ts";

import { client, orpc } from "#/lib/orpc.ts";
import { PrivateMark } from "./marks.tsx";
import { downloadExport, type ExportFormat } from "./memory-export.ts";
import { memoryVersionQuery } from "./memory-params.ts";

import { useMemorySettings } from "./memory-settings.tsx";

/** Downloads one format; large exports are fetched part by part and joined into one file. */
function useDownload() {
  const [progress, setProgress] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: (format: ExportFormat) =>
      downloadExport(format, (part, parts) => setProgress(m.notes_privacy_download_part({ part, parts }))),
    onSettled: () => setProgress(null),
    onError: (error) =>
      toast.add({
        title: m.notes_privacy_download_failed(),
        description: errorMessage(error),
        type: "error",
      }),
  });
  return { run, progress };
}

function DownloadButtons({ size = "md" }: { size?: "sm" | "md" }) {
  const { run, progress } = useDownload();
  const busy = run.isPending ? run.variables : null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {(["json", "markdown"] as const).map((format) => (
        <Button
          key={format}
          size={size}
          disabled={run.isPending}
          onClick={() => run.mutate(format)}
          className="[@media(pointer:coarse)]:h-10"
        >
          <DownloadSimple size={16} />
          {busy === format
            ? (progress ?? m.notes_privacy_download_preparing())
            : format === "json"
              ? "JSON"
              : "Markdown"}
        </Button>
      ))}
    </div>
  );
}

const RETENTION: (number | null)[] = [null, ...MEMORY_RETENTION_MONTHS];

/** Off, 3, 6, 12, 24 months as one segmented control; options above the workspace cap are disabled. */
function RetentionControl() {
  const { settings, update } = useMemorySettings();
  const ref = useRef<HTMLDivElement>(null);
  const labelId = useId();
  if (!settings) return <Skeleton className="h-10 w-72" />;
  const cap = settings.workspaceRetentionMaxMonths;
  const allowed = (months: number | null) => months === null || cap === null || months <= cap;
  const value = settings.retentionMonths;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const options = RETENTION.filter(allowed);
    // Step from the focused option: the saved value may still be catching up with a quick click.
    const focused = (event.target as HTMLElement).dataset.months;
    const current = focused === undefined ? value : focused === "off" ? null : Number(focused);
    const index = options.indexOf(current);
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
    const next = options[(index + step + options.length) % options.length] ?? null;
    update({ retentionMonths: next });
    requestAnimationFrame(() =>
      ref.current?.querySelector<HTMLButtonElement>(`[data-months="${next ?? "off"}"]`)?.focus(),
    );
  };

  const options = (
    <div
      ref={ref}
      role="radiogroup"
      aria-labelledby={labelId}
      onKeyDown={onKeyDown}
      className="inline-flex rounded-md border border-line bg-raised p-0.5"
    >
      {RETENTION.map((months) => {
        const checked = value === months;
        return (
          <button
            key={months ?? "off"}
            type="button"
            role="radio"
            data-months={months ?? "off"}
            aria-checked={checked}
            aria-label={
              months === null
                ? m.notes_privacy_retention_off()
                : m.notes_privacy_retention_months_aria({ count: months })
            }
            tabIndex={checked ? 0 : -1}
            disabled={!allowed(months)}
            onClick={() => update({ retentionMonths: months })}
            className={cx(
              "h-8 min-w-11 rounded-sm px-2.5 text-sm tabular-nums transition-colors duration-(--dur-fast) [@media(pointer:coarse)]:h-10",
              checked ? "bg-ink font-medium text-on-ink" : "text-muted hover:bg-hover hover:text-fg",
              "disabled:pointer-events-none disabled:opacity-35",
            )}
          >
            {months === null ? m.notes_privacy_retention_off() : months}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="flex flex-col gap-2.5">
      {/* "Delete after [Off 3 6 12 24] months": one sentence, so a translation can move the control. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <ParaglideMessage
          message={m.notes_privacy_retention_control}
          markup={{
            label: ({ children }) => (
              <span id={labelId} className="text-sm text-muted">
                {children}
              </span>
            ),
            options: () => options,
            unit: ({ children }) => <span className="text-sm text-muted">{children}</span>,
          }}
        />
      </div>
      <p className="text-xs text-subtle">
        {cap !== null ? m.notes_privacy_retention_capped({ count: cap }) : m.notes_privacy_retention_hint()}
      </p>
    </div>
  );
}

const PAGE = 20;
/** One name per action in `MEMORY_ACCESS_ACTIONS` (core), plus erasing, which only the person can do. */
const ACTION_LABEL: Record<string, () => string> = {
  recall_index: m.notes_access_action_recall_index,
  recall_search: m.notes_access_action_recall_search,
  recall_timeline: m.notes_access_action_recall_timeline,
  fetch: m.notes_access_action_fetch,
  search: m.notes_access_action_search,
  remember: m.notes_access_action_remember,
  update: m.notes_access_action_update,
  forget: m.notes_access_action_forget,
  create: m.notes_access_action_create,
  list: m.notes_access_action_list,
  recent_changes: m.notes_access_action_recent_changes,
  import: m.notes_access_action_import,
  erase_all: m.notes_access_action_erase_all,
} satisfies Record<MemoryAccessAction | "erase_all", () => string>;
const OUTCOME: Record<string, () => string> = {
  memory_undecided: m.notes_access_outcome_memory_undecided,
  memory_off: m.notes_access_outcome_memory_off,
  not_found: m.notes_access_outcome_not_found,
};

/** What AI clients did with the person's memory and private notes, newest first. */
function AccessLog() {
  const log = useInfiniteQuery(
    orpc.notes.memoryAccessLog.infiniteOptions({
      input: (cursor: string | undefined) => ({ limit: PAGE, ...(cursor ? { cursor } : {}) }),
      initialPageParam: undefined,
      getNextPageParam: (last) => last.nextCursor ?? undefined,
    }),
  );
  const rows = log.data?.pages.flatMap((p) => p.items) ?? [];
  if (log.isPending) {
    return (
      <div aria-hidden className="flex flex-col gap-3 border-y border-line py-3">
        {["w-3/4", "w-2/3", "w-4/5"].map((w) => (
          <Skeleton key={w} className={`h-4 ${w}`} />
        ))}
      </div>
    );
  }
  if (log.isError) {
    return (
      <div className="flex items-center gap-3 text-sm text-muted">
        {m.notes_load_failed()}
        <Button size="sm" onClick={() => void log.refetch()}>
          {m.common_try_again()}
        </Button>
      </div>
    );
  }
  if (!rows.length) return <p className="text-sm text-muted">{m.notes_access_empty()}</p>;
  return (
    <>
      <table className="w-full border-y border-line text-sm">
        <thead>
          <tr className="border-b border-line text-left text-xs text-subtle">
            <th scope="col" className="py-2 pr-3 font-medium">
              {m.notes_access_col_when()}
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              {m.notes_access_col_client()}
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              {m.notes_access_col_action()}
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              {m.notes_access_col_count()}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row) => (
            <tr key={row.id} className="align-top">
              <td className="py-2.5 pr-3 text-xs whitespace-nowrap text-muted">
                <TimeAgo date={row.at} />
              </td>
              <td className="py-2.5 pr-3 break-words text-fg">{row.client ?? m.notes_access_client_you()}</td>
              <td className="py-2.5 pr-3 text-muted">
                {ACTION_LABEL[row.action]?.() ?? row.action}
                {row.outcome !== "ok" ? (
                  <span className="mt-0.5 block text-xs text-danger">
                    {m.notes_access_refused({
                      reason: OUTCOME[row.outcome]?.() ?? row.outcome.replace(/_/g, " "),
                    })}
                  </span>
                ) : null}
              </td>
              <td className="py-2.5 text-right text-muted tabular-nums">{row.count ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {log.hasNextPage ? (
        <div className="mt-3 flex justify-center">
          <Button variant="ghost" disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>
            {log.isFetchingNextPage ? m.common_loading() : m.notes_show_more()}
          </Button>
        </div>
      ) : null}
    </>
  );
}

/** Erase everything for good: states how much, asks for the phrase, offers a download first. */
function DeleteEverything() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const version = useQuery(memoryVersionQuery);
  const live = version.data?.count ?? 0;
  const trashed = version.data?.trashed ?? 0;
  const all = live + trashed;
  const erase = useMutation({
    mutationFn: () => client.notes.eraseAllMemory({ confirm: typed.trim() }),
    onSuccess: async (result) => {
      setOpen(false);
      setTyped("");
      toast.add({ title: m.notes_privacy_erase_toast_done({ count: result.deleted }) });
      await queryClient.resetQueries({ queryKey: orpc.notes.key() });
      void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() });
      void queryClient.invalidateQueries({ queryKey: orpc.page.trashList.key() });
      void navigate({ to: "/memory" });
    },
  });
  const matches = typed.trim() === ERASE_ALL_CONFIRMATION;
  const amount = { count: all, trashed, trash: trashed ? "some" : "none" };
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted">{version.data ? m.notes_privacy_erase_summary(amount) : " "}</p>
      <Button
        variant="danger"
        disabled={!all}
        onClick={() => setOpen(true)}
        className="[@media(pointer:coarse)]:h-10"
      >
        {m.notes_privacy_erase_button()}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          if (!value) {
            setTyped("");
            erase.reset();
          }
        }}
        title={m.notes_privacy_erase_title()}
        description={m.notes_privacy_erase_description(amount)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {m.common_cancel()}
            </Button>
            <Button variant="danger" disabled={!matches || erase.isPending} onClick={() => erase.mutate()}>
              {erase.isPending ? m.notes_privacy_erase_deleting() : m.notes_privacy_erase_confirm()}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-raised px-3 py-2.5">
            <span className="text-sm text-muted">{m.notes_privacy_erase_download_first()}</span>
            <DownloadButtons size="sm" />
          </div>
          <Field
            label={
              <ParaglideMessage
                message={m.notes_privacy_erase_confirm_label}
                inputs={{ phrase: ERASE_ALL_CONFIRMATION }}
                markup={{
                  code: ({ children }) => (
                    <span className="font-mono text-xs font-semibold tracking-tight">{children}</span>
                  ),
                }}
              />
            }
            error={erase.isError ? errorMessage(erase.error) : undefined}
          >
            <Input
              value={typed}
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="characters"
              onChange={(e) => setTyped(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matches && !erase.isPending) erase.mutate();
              }}
            />
          </Field>
        </div>
      </Dialog>
    </div>
  );
}

/** The person's controls over their AI memory as data: export, retention, notices, the access log, erasing. */
export function MemoryPrivacyScreen() {
  const { settings, update } = useMemorySettings();
  return (
    <>
      <TopBar
        crumbs={[
          { label: m.nav_notes(), link: { to: "/notes" } },
          { label: m.nav_memory(), link: { to: "/memory" } },
          { label: m.nav_memory_privacy() },
        ]}
      />
      <div className="mx-auto w-full max-w-2xl px-4 pt-12 pb-24 sm:px-6 md:px-10 md:pt-16">
        <header>
          <h1 className="font-display text-3xl text-fg md:text-4xl">{m.nav_memory_privacy()}</h1>
          <p className="mt-3 flex h-5 items-center text-xs text-subtle">
            <PrivateMark label size={13} />
          </p>
        </header>
        <div className="mt-10 flex flex-col gap-10">
          <SettingsSection title={m.notes_privacy_download()}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-muted">{m.notes_privacy_download_hint()}</p>
              <DownloadButtons />
            </div>
          </SettingsSection>

          <SettingsSection title={m.notes_privacy_retention()}>
            <RetentionControl />
          </SettingsSection>

          <SettingsSection title={m.notes_privacy_notices()}>
            <div className="-mt-4">
              <Setting
                title={m.notes_privacy_notices_title()}
                description={m.notes_privacy_notices_description()}
                checked={settings?.notices ?? true}
                disabled={!settings}
                onChange={(notices) => update({ notices })}
              />
            </div>
          </SettingsSection>

          <SettingsSection title={m.notes_privacy_activity()}>
            <AccessLog />
          </SettingsSection>

          <SettingsSection title={m.notes_privacy_erase()} tone="danger">
            <DeleteEverything />
          </SettingsSection>
        </div>
      </div>
    </>
  );
}
