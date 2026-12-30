import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { cx } from "@octavo/ui/cx";
import { MenuItem } from "@octavo/ui/menu";
import { toast } from "@octavo/ui/toast";
import { BookOpenText, CheckCircle, Checks } from "@phosphor-icons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { shortDay } from "#/features/tasks/days.ts";
import { AskDialog } from "./ask-dialog.tsx";
import { PeopleDialog } from "./people-dialog.tsx";
import { formatMoment, isOverdue, useRefreshReads } from "./queries.ts";

type Page = Pick<AppOutputs["page"]["get"], "id" | "title" | "space">;

const CONFIRM_ID = "confirm-read";

/** Read confirmations of a page: shared by its meta line, menu, the bar below the text and the dialogs. */
export function usePageReads(page: Page) {
  const { data } = useQuery({
    ...orpc.readRequests.page.queryOptions({ input: { pageId: page.id } }),
    enabled: page.space.kind === "standard",
  });
  const [open, setOpen] = useState<"ask" | "people" | null>(null);
  return { page, data, open, setOpen };
}
type Reads = ReturnType<typeof usePageReads>;

const markClass = cx(
  "relative inline-flex h-5 items-center gap-1 rounded-pill px-2 text-xs font-medium",
  "transition-opacity duration-(--dur-fast) hover:opacity-80",
  // A finger gets more room than the mark shows.
  "after:absolute after:inset-x-0 after:-inset-y-2.5",
);

/** In the meta line: "please read" for people asked, the progress for editors. */
export function ReadMarks({ reads }: { reads: Reads }) {
  const { data, setOpen } = reads;
  const mine = data?.mine;
  const progress = data?.progress;
  return (
    <>
      {mine && !mine.confirmedAt ? (
        <button
          type="button"
          className={cx(markClass, "bg-mark-soft text-fg")}
          onClick={() => {
            const target = document.getElementById(CONFIRM_ID);
            target?.scrollIntoView({ block: "center" });
            target?.focus({ preventScroll: true });
          }}
        >
          <BookOpenText size={13} aria-hidden />
          {isOverdue(mine.dueOn) ? m.read_requests_mark_overdue() : m.read_requests_mark_open()}
        </button>
      ) : null}
      {progress ? (
        <button
          type="button"
          className={cx(
            markClass,
            progress.total > 0 && progress.confirmed === progress.total
              ? "bg-success-soft text-success"
              : "bg-active text-muted",
          )}
          onClick={() => setOpen("people")}
        >
          <Checks size={13} aria-hidden />
          {m.read_requests_progress({ confirmed: progress.confirmed, total: progress.total })}
        </button>
      ) : null}
    </>
  );
}

export function ReadMenuItem({ reads }: { reads: Reads }) {
  const { data, setOpen } = reads;
  if (!data?.canAsk) return null;
  return (
    <MenuItem icon={<Checks size={16} />} onClick={() => setOpen(data.progress ? "people" : "ask")}>
      {data.progress ? m.read_requests_menu_view() : m.read_requests_menu_ask()}
    </MenuItem>
  );
}

/** Below the text, where someone who read it arrives: the button to confirm. */
export function ReadBar({ reads, className }: { reads: Reads; className?: string }) {
  const { page, data } = reads;
  const refresh = useRefreshReads();
  const done = useRef<HTMLParagraphElement>(null);
  const mine = data?.mine;
  const confirm = useMutation({
    mutationFn: (version: number) => client.readRequests.confirm({ pageId: page.id, version }),
    onSuccess: async () => {
      await refresh();
      // The button is gone; keep the place for keyboard and screen reader.
      done.current?.focus({ preventScroll: true });
    },
    onError: (error) => {
      toast.add({
        title: m.read_requests_toast_not_confirmed(),
        description: errorMessage(error),
        type: "error",
      });
      // Asked again or the request ended in the meantime.
      void refresh();
    },
  });
  if (!mine) return null;

  const { confirmedAt, dueOn, requestedByName: name, version } = mine;
  if (confirmedAt) {
    return (
      <p
        ref={done}
        tabIndex={-1}
        className={cx("flex items-center gap-2 text-sm text-muted outline-none", className)}
      >
        <CheckCircle size={16} weight="fill" className="shrink-0 text-success" aria-hidden />
        {m.read_requests_bar_confirmed({ date: formatMoment(confirmedAt) })}
      </p>
    );
  }
  const date = dueOn ? shortDay(dueOn) : null;
  const text = name
    ? date
      ? m.read_requests_bar_asked_due({ name, date })
      : m.read_requests_bar_asked({ name })
    : date
      ? m.read_requests_bar_asked_unnamed_due({ date })
      : m.read_requests_bar_asked_unnamed();
  return (
    <section
      aria-label={m.read_requests_bar_aria()}
      className={cx(
        "flex flex-col gap-3 border-y border-line py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6",
        className,
      )}
    >
      <p className="min-w-0 text-sm text-fg">
        {text}
        {isOverdue(dueOn) ? (
          <span className="ml-1.5 font-medium text-danger">{m.read_requests_people_overdue()}</span>
        ) : null}
      </p>
      <Button
        id={CONFIRM_ID}
        variant="primary"
        className="[@media(pointer:coarse)]:h-10"
        disabled={confirm.isPending}
        onClick={() => confirm.mutate(version)}
      >
        <CheckCircle size={16} />
        {m.read_requests_bar_confirm()}
      </Button>
    </section>
  );
}

export function ReadDialogs({ reads }: { reads: Reads }) {
  const { page, data, open, setOpen } = reads;
  if (!data?.canAsk || !open) return null;
  const close = () => setOpen(null);
  return open === "ask" ? (
    <AskDialog pageId={page.id} current={data.progress} onClose={close} />
  ) : (
    <PeopleDialog pageId={page.id} title={page.title} onAdd={() => setOpen("ask")} onClose={close} />
  );
}
