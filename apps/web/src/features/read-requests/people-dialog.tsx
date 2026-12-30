import { csvFile } from "@octavo/core/csv";
import { m } from "@octavo/i18n/messages";
import { Avatar } from "@octavo/ui/avatar";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { IconButton } from "@octavo/ui/icon-button";
import { Menu, MenuItem, MenuSeparator } from "@octavo/ui/menu";
import { Skeleton } from "@octavo/ui/skeleton";
import { toast } from "@octavo/ui/toast";
import { Bell, DotsThree, DownloadSimple, Trash, UserPlus } from "@phosphor-icons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useId, useState } from "react";
import { saveBlob } from "#/features/export/download.ts";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { shortDay } from "#/features/tasks/days.ts";
import { type AskedPerson, formatMoment, isOverdue, type ReadPeople, useRefreshReads } from "./queries.ts";

const statusOf = (person: AskedPerson, overdue: boolean) =>
  person.confirmedAt
    ? m.read_requests_csv_status_confirmed()
    : !person.canRead
      ? m.read_requests_people_no_access()
      : overdue
        ? m.read_requests_people_overdue()
        : m.read_requests_people_open();

function exportCsv(data: ReadPeople, title: string) {
  const overdue = isOverdue(data.dueOn);
  const csv = csvFile([
    [
      m.read_requests_csv_name(),
      m.read_requests_csv_email(),
      m.read_requests_csv_status(),
      m.read_requests_csv_confirmed_at(),
    ],
    ...data.people.map((p) => [
      p.name,
      p.email,
      statusOf(p, overdue),
      p.confirmedAt ? formatMoment(p.confirmedAt) : "",
    ]),
  ]);
  const name = title
    .replace(/[\\/:*?"<>|\p{Cc}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  saveBlob(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
    `${[m.read_requests_csv_file(), name].filter(Boolean).join(" ")}.csv`,
  );
}

function PeopleGroup({
  title,
  people,
  note,
}: {
  title: string;
  people: AskedPerson[];
  note: (person: AskedPerson) => ReactNode;
}) {
  const id = useId();
  if (!people.length) return null;
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="mb-1 flex items-baseline gap-2 text-sm font-medium text-fg">
        {title}
        <span className="font-normal text-subtle tabular-nums">{people.length}</span>
      </h3>
      <ul className="divide-y divide-line">
        {people.map((person) => (
          <li key={person.userId} className="flex items-center gap-3 py-2">
            <Avatar name={person.name} src={person.image} size={26} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-fg">{person.name}</span>
              <span className="block truncate text-xs text-muted">{note(person)}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Who confirmed the page and who has not, with everything an editor can do about it. */
export function PeopleDialog({
  pageId,
  title,
  onAdd,
  onClose,
}: {
  pageId: string;
  title: string;
  onAdd: () => void;
  onClose: () => void;
}) {
  const refresh = useRefreshReads();
  const { data, isError } = useQuery({
    ...orpc.readRequests.people.queryOptions({ input: { pageId } }),
    staleTime: 0,
  });
  const [removing, setRemoving] = useState(false);
  const [now] = useState(() => Date.now());
  const failed = (error: unknown) =>
    toast.add({ title: m.read_requests_toast_failed(), description: errorMessage(error), type: "error" });

  const remind = useMutation({
    mutationFn: () => client.readRequests.remind({ pageId }),
    onSuccess: ({ reminded }) => toast.add({ title: m.read_requests_toast_reminded({ count: reminded }) }),
    onError: failed,
    onSettled: refresh,
  });
  const renew = useMutation({
    mutationFn: () =>
      // A day that has passed cannot be asked for again.
      client.readRequests.renew({ pageId, ...(isOverdue(data?.dueOn ?? null) ? { dueOn: null } : {}) }),
    onSuccess: ({ asked }) => toast.add({ title: m.read_requests_toast_renewed({ count: asked }) }),
    onError: failed,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: () => client.readRequests.remove({ pageId }),
    onSuccess: async () => {
      toast.add({ title: m.read_requests_toast_removed() });
      onClose();
      await refresh();
    },
    onError: failed,
  });

  const open = data?.people.filter((p) => !p.confirmedAt && p.canRead) ?? [];
  const blocked = data?.people.filter((p) => !p.confirmedAt && !p.canRead) ?? [];
  const confirmed = data?.people.filter((p) => p.confirmedAt) ?? [];
  const overdue = isOverdue(data?.dueOn ?? null);
  const tooSoon = data ? data.remindFrom.getTime() > now : true;

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={m.read_requests_people_title()}
      className="w-[min(34rem,calc(100vw-1.5rem))]"
    >
      {isError && !data ? (
        <p role="alert" className="text-sm text-muted">
          {m.read_requests_people_load_failed()}
        </p>
      ) : !data ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-6 w-2/5" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="text-md text-fg tabular-nums">
                {m.read_requests_progress({ confirmed: data.confirmed, total: data.total })}
              </p>
              {data.dueOn ? (
                <p className={overdue && open.length ? "text-sm text-danger" : "text-sm text-muted"}>
                  {m.read_requests_people_due({ date: shortDay(data.dueOn) })}
                </p>
              ) : null}
            </div>
            <div aria-hidden className="mt-2 h-1 overflow-hidden rounded-pill bg-active">
              <div
                className="h-full rounded-pill bg-success"
                style={{ width: `${data.total ? (data.confirmed / data.total) * 100 : 0}%` }}
              />
            </div>
          </div>
          {data.changedSince ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-mark-soft px-3 py-2.5 text-sm text-fg">
              {m.read_requests_changed()}
              <Button size="sm" disabled={renew.isPending} onClick={() => renew.mutate()}>
                {m.read_requests_renew()}
              </Button>
            </div>
          ) : null}
          <div
            tabIndex={0}
            role="group"
            aria-label={m.read_requests_people_title()}
            className="-mx-2 flex max-h-[min(24rem,45dvh)] flex-col gap-5 overflow-y-auto overscroll-contain rounded-md px-2"
          >
            <PeopleGroup
              title={m.read_requests_people_open()}
              people={open}
              note={(p) =>
                p.confirmedBefore
                  ? m.read_requests_people_before({ date: formatMoment(p.confirmedBefore) })
                  : p.email
              }
            />
            <PeopleGroup title={m.read_requests_people_no_access()} people={blocked} note={(p) => p.email} />
            <PeopleGroup
              title={m.read_requests_csv_status_confirmed()}
              people={confirmed}
              note={(p) =>
                p.confirmedAt ? m.read_requests_people_confirmed({ date: formatMoment(p.confirmedAt) }) : null
              }
            />
          </div>
          {removing ? (
            <div role="alert" className="flex flex-col gap-3 rounded-md bg-hover p-3">
              <p className="text-sm text-fg">{m.read_requests_remove_confirm()}</p>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setRemoving(false)}>
                  {m.common_cancel()}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate()}
                >
                  {m.read_requests_remove()}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {open.length && tooSoon ? (
                <p id="remind-from" className="w-full text-xs text-subtle sm:mr-auto sm:w-auto">
                  {m.read_requests_remind_from({ date: formatMoment(data.remindFrom) })}
                </p>
              ) : null}
              <Menu
                align="end"
                trigger={
                  <IconButton label={m.read_requests_more()} className="[@media(pointer:coarse)]:size-10">
                    <DotsThree size={18} weight="bold" />
                  </IconButton>
                }
              >
                <MenuItem icon={<UserPlus size={16} />} onClick={onAdd}>
                  {m.read_requests_add_people()}
                </MenuItem>
                <MenuItem icon={<DownloadSimple size={16} />} onClick={() => exportCsv(data, title)}>
                  {m.read_requests_export()}
                </MenuItem>
                <MenuSeparator />
                <MenuItem danger icon={<Trash size={16} />} onClick={() => setRemoving(true)}>
                  {m.read_requests_remove()}
                </MenuItem>
              </Menu>
              {open.length ? (
                <Button
                  aria-describedby={tooSoon ? "remind-from" : undefined}
                  disabled={tooSoon || remind.isPending}
                  onClick={() => remind.mutate()}
                >
                  <Bell size={16} />
                  {m.read_requests_remind()}
                </Button>
              ) : null}
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
