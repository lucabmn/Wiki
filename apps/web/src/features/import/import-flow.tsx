import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { ORPCError } from "@orpc/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { sendFile } from "#/features/editor/uploads.ts";
import { client, orpc } from "#/lib/orpc.ts";
import type { ImportDialogProps } from "./import-dialog.tsx";
import { selectedParent } from "./plan.ts";
import { problemText } from "./problem-text.ts";
import { readFiles, type ReadResult } from "./read.ts";
import { type ImportApi, type Outcome, runImport, type RunItem } from "./run.ts";
import { ChooseStep, ProgressStep, ResultStep, ReviewStep, SpaceField } from "./steps.tsx";
import { ImportProblem } from "./types.ts";

type Step = "choose" | "reading" | "review" | "running" | "done";
type Progress = { done: number; total: number; title: string };

const apiFor = (spaceId: string): ImportApi => ({
  create: (page) => client.page.create({ spaceId, ...page }),
  update: (page) => client.page.update(page),
  upload: (file, pageId) => sendFile(file, pageId, () => undefined),
  isRateLimit: (error) =>
    error instanceof ORPCError
      ? error.status === 429
      : // Uploads report a refusal only by its text.
        error instanceof Error && error.message === m.common_error_rate_limited(),
});

export default function ImportFlow({ open, onOpenChange, spaceId }: ImportDialogProps) {
  const queryClient = useQueryClient();
  const spaces = useQuery({ ...orpc.space.list.queryOptions(), enabled: open && !spaceId });
  const editable = (spaces.data ?? []).filter((space) => space.kind === "standard" && space.canEdit);

  const [step, setStep] = useState<Step>("choose");
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress>({ done: 0, total: 0, title: "" });
  const [waiting, setWaiting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [read, setRead] = useState<ReadResult | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [titles, setTitles] = useState<ReadonlyMap<string, string>>(new Map());
  const [keepOriginal, setKeepOriginal] = useState(true);
  const [chosenSpace, setChosenSpace] = useState<string | null>(null);
  const [run, setRun] = useState<{ items: RunItem[]; outcomes: Map<string, Outcome> } | null>(null);

  const controller = useRef<AbortController | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const target = spaceId ?? chosenSpace ?? editable[0]?.id ?? null;

  useEffect(() => () => controller.current?.abort(), []);

  // The button that led here is gone; keep the focus inside the dialog.
  const firstStep = useRef(true);
  useEffect(() => {
    if (firstStep.current) firstStep.current = false;
    else body.current?.focus();
  }, [step]);

  // Closing the tab would cut the import off.
  useEffect(() => {
    if (step !== "running") return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [step]);

  const reset = () => {
    controller.current?.abort();
    setStep("choose");
    setError(null);
    setRead(null);
    setRun(null);
    setTitles(new Map());
  };

  const choose = async (files: File[]) => {
    const abort = new AbortController();
    controller.current = abort;
    setError(null);
    setProgress({ done: 0, total: 0, title: "" });
    setStep("reading");
    try {
      const result = await readFiles(files, {
        signal: abort.signal,
        onProgress: (done, total) => setProgress({ done, total, title: "" }),
      });
      if (abort.signal.aborted) return;
      setRead(result);
      setSelected(new Set(result.items.filter((item) => !item.problem).map((item) => item.id)));
      setTitles(new Map());
      setStep("review");
    } catch (failure) {
      if (abort.signal.aborted) return;
      setError(problemText(failure instanceof ImportProblem ? failure.problem : "damaged"));
      setStep("choose");
    }
  };

  const start = async (items: RunItem[], outcomes: Map<string, Outcome>) => {
    if (!target) return;
    const abort = new AbortController();
    controller.current = abort;
    setStopping(false);
    setRun({ items, outcomes });
    setProgress({ done: 0, total: items.length, title: "" });
    setStep("running");
    await runImport(items, outcomes, {
      api: apiFor(target),
      signal: abort.signal,
      ...(read ? { aliases: read.aliases } : {}),
      onProgress: (done, item) => setProgress({ done, total: items.length, title: item.title }),
      onWait: setWaiting,
    });
    setWaiting(false);
    setConfirming(false);
    setStep("done");
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.page.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.space.key() }),
    ]);
  };

  const submit = () => {
    if (!read) return;
    const byId = new Map(read.items.map((item) => [item.id, item]));
    const items = read.items
      .filter((item) => selected.has(item.id))
      .map((item): RunItem => ({
        id: item.id,
        path: item.path,
        parentId: selectedParent(item, byId, selected),
        title: (titles.get(item.id) ?? item.title).trim() || item.title,
        doc: item.doc,
        original: keepOriginal ? item.original : null,
      }));
    void start(items, new Map());
  };

  const stop = () => {
    setStopping(true);
    setConfirming(false);
    controller.current?.abort();
  };

  const close = (next: boolean) => {
    if (!next && step === "running") {
      if (!stopping) setConfirming(true);
      return;
    }
    if (!next && step === "reading") reset();
    onOpenChange(next);
    // A finished import starts fresh next time (once the dialog has faded out); unfinished work stays.
    if (!next && step === "done") setTimeout(reset, 250);
  };

  const space = spaceId ? null : (
    <SpaceField spaces={editable} loading={spaces.isPending} value={target} onChange={setChosenSpace} />
  );
  const complete = run ? run.items.every((item) => run.outcomes.get(item.id)?.page) : false;
  const stopped = run ? run.items.some((item) => !run.outcomes.has(item.id)) : false;
  const title = {
    choose: m.import_title,
    reading: m.import_title,
    review: m.import_title_review,
    running: m.import_title_running,
    done: stopped ? m.import_title_stopped : m.import_title_done,
  }[step]();

  const footer =
    step === "review" ? (
      <>
        <Button variant="ghost" className="mr-auto" onClick={reset}>
          {m.import_back()}
        </Button>
        <Button variant="primary" disabled={!selected.size || !target} onClick={submit}>
          {m.import_submit({ count: selected.size })}
        </Button>
      </>
    ) : step === "running" ? (
      <Button onClick={stop} disabled={stopping}>
        {m.import_stop()}
      </Button>
    ) : step === "done" && run ? (
      <>
        <Button variant="ghost" className="mr-auto" onClick={reset}>
          {m.import_more()}
        </Button>
        {complete ? null : (
          <Button onClick={() => void start(run.items, run.outcomes)}>
            {stopped ? m.import_resume() : m.common_try_again()}
          </Button>
        )}
        <Button variant="primary" onClick={() => close(false)}>
          {m.import_finish()}
        </Button>
      </>
    ) : null;

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={close}
        title={title}
        footer={footer}
        className="sm:w-[min(40rem,calc(100vw-2rem))]!"
      >
        <div ref={body} tabIndex={-1} className="flex min-w-0 flex-col gap-4 outline-none">
          {step === "choose" ? (
            <ChooseStep onFiles={(files) => void choose(files)} error={error}>
              {space}
            </ChooseStep>
          ) : step === "reading" ? (
            <ProgressStep label={m.import_reading()} done={progress.done} total={progress.total} />
          ) : step === "review" && read ? (
            <ReviewStep
              read={read}
              selected={selected}
              onSelect={setSelected}
              titles={titles}
              onTitle={(id, value) => setTitles((all) => new Map(all).set(id, value))}
              keepOriginal={keepOriginal}
              onKeepOriginal={setKeepOriginal}
            >
              {space}
            </ReviewStep>
          ) : step === "running" ? (
            <ProgressStep
              label={stopping ? m.import_stopping() : waiting ? m.import_waiting() : progress.title}
              done={progress.done}
              total={progress.total}
            />
          ) : run ? (
            <ResultStep items={run.items} outcomes={run.outcomes} onNavigate={() => close(false)} />
          ) : null}
        </div>
      </Dialog>
      <Dialog
        open={confirming}
        onOpenChange={setConfirming}
        title={m.import_stop_title()}
        description={m.import_stop_text()}
        footer={
          <>
            <Button onClick={() => setConfirming(false)}>{m.import_stop_continue()}</Button>
            <Button variant="danger" onClick={stop}>
              {m.import_stop_confirm()}
            </Button>
          </>
        }
      />
    </>
  );
}
