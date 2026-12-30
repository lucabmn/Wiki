import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Checkbox } from "@octavo/ui/checkbox";
import { Dialog } from "@octavo/ui/dialog";
import { IconButton } from "@octavo/ui/icon-button";
import { toast } from "@octavo/ui/toast";
import { X } from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { SubjectLine, SubjectPicker } from "#/features/access/subject-picker.tsx";
import { type Subject, subjectKey } from "#/features/access/subjects.ts";
import { DayButton } from "#/features/tasks/day-button.tsx";
import { errorMessage } from "#/lib/errors.ts";
import { client } from "#/lib/orpc.ts";
import { useRefreshReads } from "./queries.ts";

/** Asks people and groups to confirm the page, or adds some to a running request (`current`). */
export function AskDialog({
  pageId,
  current,
  onClose,
}: {
  pageId: string;
  current: { dueOn: string | null } | null;
  onClose: () => void;
}) {
  const refresh = useRefreshReads();
  const [everyone, setEveryone] = useState(false);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [dueOn, setDueOn] = useState(current?.dueOn ?? null);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<{ userId: string; name: string }[] | null>(null);

  const ask = useMutation({
    mutationFn: () =>
      client.readRequests.ask({
        pageId,
        everyone,
        subjects: everyone ? [] : subjects.map(({ type, id }) => ({ type, id })),
        dueOn,
      }),
    onSuccess: async ({ asked, cannotRead }) => {
      await refresh();
      if (asked) toast.add({ title: m.read_requests_toast_asked({ count: asked }) });
      else if (!cannotRead.length) toast.add({ title: m.read_requests_toast_none_new() });
      if (cannotRead.length) setBlocked(cannotRead);
      else onClose();
    },
    onError: (failure) => setError(errorMessage(failure)),
  });

  const submit = () => {
    if (!everyone && !subjects.length) setError(m.read_requests_ask_error_nobody());
    else ask.mutate();
  };
  const onOpenChange = (open: boolean) => {
    if (!open) onClose();
  };

  if (blocked) {
    return (
      <Dialog
        open
        onOpenChange={onOpenChange}
        title={m.read_requests_blocked_title()}
        description={m.read_requests_blocked_body()}
        footer={
          <Button variant="primary" onClick={onClose}>
            {m.read_requests_done()}
          </Button>
        }
      >
        <ul className="max-h-64 divide-y divide-line overflow-y-auto border-y border-line">
          {blocked.map((person) => (
            <li key={person.userId} className="py-2.5 text-sm text-fg">
              {person.name}
            </li>
          ))}
        </ul>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={current ? m.read_requests_ask_add_title() : m.read_requests_ask_title()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {m.common_cancel()}
          </Button>
          <Button variant="primary" disabled={ask.isPending} onClick={submit}>
            {m.read_requests_ask_submit()}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-2 text-sm font-medium text-fg">{m.read_requests_ask_who()}</legend>
          <label className="flex min-h-10 cursor-pointer items-center gap-3 text-sm text-fg">
            <Checkbox
              checked={everyone}
              onCheckedChange={(on) => {
                setEveryone(on);
                setError(null);
              }}
            />
            {m.read_requests_ask_everyone()}
          </label>
          {everyone ? null : (
            <>
              <SubjectPicker
                exclude={new Set(subjects.map(subjectKey))}
                onPick={(subject) => {
                  setSubjects([...subjects, subject]);
                  setError(null);
                }}
              />
              {subjects.length ? (
                <ul className="max-h-60 divide-y divide-line overflow-y-auto border-b border-line">
                  {subjects.map((s) => (
                    <li key={subjectKey(s)} className="py-2">
                      <SubjectLine
                        subject={s}
                        trailing={
                          <IconButton
                            label={m.access_remove_subject({ name: s.name })}
                            size="sm"
                            className="[@media(pointer:coarse)]:size-10"
                            onClick={() =>
                              setSubjects(subjects.filter((x) => subjectKey(x) !== subjectKey(s)))
                            }
                          >
                            <X size={14} />
                          </IconButton>
                        }
                      />
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </fieldset>
        <div className="flex flex-col items-start gap-2">
          <span aria-hidden className="text-sm font-medium text-fg">
            {m.read_requests_ask_due()}
          </span>
          <DayButton
            label={m.read_requests_ask_due()}
            placeholder={m.tasks_date_remove()}
            value={dueOn}
            onChange={(day) => {
              setDueOn(day);
              setError(null);
            }}
          />
        </div>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
