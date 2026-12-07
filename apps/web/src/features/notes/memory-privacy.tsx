import {
  ERASE_ALL_CONFIRMATION,
  MEMORY_ACCESS_ACTIONS,
  MEMORY_RETENTION_MONTHS,
} from "@octavo/core/memory-options";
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
import { errorMessage } from "#/components/shell/network-status.tsx";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { Setting } from "#/features/integrations/integrations-settings.tsx";
import { SettingsSection } from "#/features/settings/settings-page.tsx";

import { client, orpc } from "#/lib/orpc.ts";
import { MEMORY_NAME, MEMORY_PRIVACY_NAME as PRIVACY_TITLE, NOTES_NAME, PrivateMark } from "./marks.tsx";
import { downloadExport, type ExportFormat } from "./memory-export.ts";
import { memoryVersionQuery } from "./memory-params.ts";

import { useMemorySettings } from "./memory-settings.tsx";

const entries = (n: number) => (n === 1 ? "1 entry" : `${n} entries`);

/** Downloads one format; large exports are fetched part by part and joined into one file. */
function useDownload() {
  const [progress, setProgress] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: (format: ExportFormat) =>
      downloadExport(format, (part, parts) => setProgress(`Part ${part} of ${parts}…`)),
    onSettled: () => setProgress(null),
    onError: (error) =>
      toast.add({ title: "Download failed", description: errorMessage(error), type: "error" }),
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
          {busy === format ? (progress ?? "Preparing…") : format === "json" ? "JSON" : "Markdown"}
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

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span id={labelId} className="text-sm text-muted">
          Delete after
        </span>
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
                aria-label={months === null ? "Off" : `${months} months`}
                tabIndex={checked ? 0 : -1}
                disabled={!allowed(months)}
                onClick={() => update({ retentionMonths: months })}
                className={cx(
                  "h-8 min-w-11 rounded-sm px-2.5 text-sm tabular-nums transition-colors duration-(--dur-fast) [@media(pointer:coarse)]:h-10",
                  checked ? "bg-ink font-medium text-on-ink" : "text-muted hover:bg-hover hover:text-fg",
                  "disabled:pointer-events-none disabled:opacity-35",
                )}
              >
                {months === null ? "Off" : months}
              </button>
            );
          })}
        </div>
        <span className="text-sm text-muted">months</span>
      </div>
      <p className="text-xs text-subtle">
        {cap !== null
          ? `Your workspace deletes entries after ${cap} months at most, pinned ones too.`
          : "Entries neither changed nor read by AI for that long. Pinned ones stay."}
      </p>
    </div>
  );
}

const PAGE = 20;
const ACTION_LABEL: Record<string, string> = { ...MEMORY_ACCESS_ACTIONS, erase_all: "Delete all memory" };
const OUTCOME: Record<string, string> = {
  memory_undecided: "Memory not turned on",
  memory_off: "Memory off",
  not_found: "Not found",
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
        Did not load.
        <Button size="sm" onClick={() => void log.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (!rows.length) return <p className="text-sm text-muted">No AI activity yet.</p>;
  return (
    <>
      <table className="w-full border-y border-line text-sm">
        <thead>
          <tr className="border-b border-line text-left text-xs text-subtle">
            <th scope="col" className="py-2 pr-3 font-medium">
              When
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Client
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Action
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Count
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row) => (
            <tr key={row.id} className="align-top">
              <td className="py-2.5 pr-3 text-xs whitespace-nowrap text-muted">
                <TimeAgo date={row.at} />
              </td>
              <td className="py-2.5 pr-3 break-words text-fg">{row.client ?? "You"}</td>
              <td className="py-2.5 pr-3 text-muted">
                {ACTION_LABEL[row.action] ?? row.action}
                {row.outcome !== "ok" ? (
                  <span className="mt-0.5 block text-xs text-danger">
                    Refused: {OUTCOME[row.outcome] ?? row.outcome.replace(/_/g, " ")}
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
            {log.isFetchingNextPage ? "Loading…" : "Show more"}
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
      toast.add({
        title:
          result.deleted === 1 ? "1 entry deleted for good" : `${result.deleted} entries deleted for good`,
      });
      await queryClient.resetQueries({ queryKey: orpc.notes.key() });
      void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() });
      void queryClient.invalidateQueries({ queryKey: orpc.page.trashList.key() });
      void navigate({ to: "/memory" });
    },
  });
  const matches = typed.trim() === ERASE_ALL_CONFIRMATION;
  const amount = trashed ? `${entries(all)}, ${trashed} of them in the trash` : entries(all);
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted">
        {version.data ? `${amount}. Notes that are not memory stay.` : " "}
      </p>
      <Button
        variant="danger"
        disabled={!all}
        onClick={() => setOpen(true)}
        className="[@media(pointer:coarse)]:h-10"
      >
        Delete all memory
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
        title="Delete all AI memory?"
        description={`${amount}. Gone for good: there is no undo.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={!matches || erase.isPending} onClick={() => erase.mutate()}>
              {erase.isPending ? "Deleting…" : "Delete everything"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-raised px-3 py-2.5">
            <span className="text-sm text-muted">Download first</span>
            <DownloadButtons size="sm" />
          </div>
          <Field
            label={
              <>
                Type{" "}
                <span className="font-mono text-xs font-semibold tracking-tight">
                  {ERASE_ALL_CONFIRMATION}
                </span>{" "}
                to confirm
              </>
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
          { label: NOTES_NAME, link: { to: "/notes" } },
          { label: MEMORY_NAME, link: { to: "/memory" } },
          { label: PRIVACY_TITLE },
        ]}
      />
      <div className="mx-auto w-full max-w-2xl px-4 pt-12 pb-24 sm:px-6 md:px-10 md:pt-16">
        <header>
          <h1 className="font-display text-3xl text-fg md:text-4xl">{PRIVACY_TITLE}</h1>
          <p className="mt-3 flex h-5 items-center text-xs text-subtle">
            <PrivateMark label size={13} />
          </p>
        </header>
        <div className="mt-10 flex flex-col gap-10">
          <SettingsSection title="Download">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-muted">Every entry with its history, also from the trash.</p>
              <DownloadButtons />
            </div>
          </SettingsSection>

          <SettingsSection title="Auto-delete">
            <RetentionControl />
          </SettingsSection>

          <SettingsSection title="Notices">
            <div className="-mt-4">
              <Setting
                title="Inbox notices"
                description="When an AI saves or changes memory."
                checked={settings?.notices ?? true}
                disabled={!settings}
                onChange={(notices) => update({ notices })}
              />
            </div>
          </SettingsSection>

          <SettingsSection title="AI activity">
            <AccessLog />
          </SettingsSection>

          <SettingsSection title="Delete everything" tone="danger">
            <DeleteEverything />
          </SettingsSection>
        </div>
      </div>
    </>
  );
}
