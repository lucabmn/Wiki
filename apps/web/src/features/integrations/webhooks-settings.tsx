import { Badge } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { Checkbox } from "@octavo/ui/checkbox";
import { Dialog } from "@octavo/ui/dialog";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { Switch } from "@octavo/ui/switch";
import { toast } from "@octavo/ui/toast";
import { WebhooksLogo } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { errorMessage } from "#/components/shell/network-status.tsx";
import { timeAgo } from "#/lib/format.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { CopyField } from "./copy.tsx";

type Webhook = Awaited<ReturnType<typeof client.webhooks.list>>[number];
type EventType = NonNullable<Parameters<typeof client.webhooks.create>[0]["events"]>[number];

const EVENT_GROUPS: { label: string; events: { type: EventType; label: string }[] }[] = [
  {
    label: "Pages",
    events: [
      { type: "page.created", label: "Created" },
      { type: "page.updated", label: "Edited" },
      { type: "page.moved", label: "Moved" },
      { type: "page.published", label: "Published" },
      { type: "page.trashed", label: "Trashed" },
      { type: "page.restored", label: "Restored" },
      { type: "page.deleted", label: "Deleted" },
    ],
  },
  {
    label: "Spaces",
    events: [
      { type: "space.created", label: "Created" },
      { type: "space.updated", label: "Changed" },
      { type: "space.access_changed", label: "Access changed" },
      { type: "space.archived", label: "Archived" },
    ],
  },
];

const SIGNATURE_HELP = (
  <>
    Verify <code className="font-mono text-[0.92em] text-fg">Octavo-Signature: t=…,v1=…</code>: HMAC-SHA256 of{" "}
    <code className="font-mono text-[0.92em] text-fg">{"{t}.{body}"}</code> with this secret.
  </>
);

const listKey = () => orpc.webhooks.list.queryKey();

function AddWebhookDialog() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [all, setAll] = useState(true);
  const [events, setEvents] = useState<EventType[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      client.webhooks.create({ url: url.trim(), description: description.trim(), events: all ? [] : events }),
    onSuccess: (created) => {
      setSecret(created.secret);
      void queryClient.invalidateQueries({ queryKey: listKey() });
    },
    onError: (failure) => setError(errorMessage(failure)),
  });

  function reset(next: boolean) {
    setOpen(next);
    if (!next) {
      setUrl("");
      setDescription("");
      setAll(true);
      setEvents([]);
      setError(null);
      setSecret(null);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!/^https?:\/\//i.test(url.trim())) return setError("Enter the full URL, starting with https://");
    if (!all && events.length === 0) return setError("Pick at least one event.");
    setError(null);
    create.mutate();
  }

  const toggle = (type: EventType, on: boolean) =>
    setEvents((list) => (on ? [...list, type] : list.filter((t) => t !== type)));

  return (
    <Dialog
      open={open}
      onOpenChange={reset}
      trigger={<Button size="sm">Add webhook</Button>}
      title={secret ? "Webhook added" : "Add webhook"}
      description={
        secret ? "Copy the signing secret now. It is shown only once." : "Octavo POSTs each change as JSON."
      }
      footer={
        secret ? (
          <Button variant="primary" onClick={() => reset(false)}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => reset(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="add-webhook" disabled={create.isPending}>
              Add webhook
            </Button>
          </>
        )
      }
    >
      {secret ? (
        <div className="flex flex-col gap-3">
          <CopyField label="Signing secret" value={secret} secret />
          <p className="text-sm text-muted">{SIGNATURE_HELP}</p>
        </div>
      ) : (
        <form id="add-webhook" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <Field label="URL" error={error}>
            <Input
              value={url}
              type="url"
              placeholder="https://ai.example.com/hooks/octavo"
              autoComplete="off"
              autoFocus
              onChange={(e) => setUrl(e.currentTarget.value)}
            />
          </Field>
          <Field label="Note">
            <Input
              value={description}
              placeholder="Keeps the AI platform index fresh"
              maxLength={200}
              autoComplete="off"
              onChange={(e) => setDescription(e.currentTarget.value)}
            />
          </Field>
          <fieldset className="flex flex-col gap-2.5">
            <legend className="mb-1.5 text-sm font-medium text-fg">Events</legend>
            <label className="flex items-center gap-2.5 text-sm text-fg">
              <Checkbox checked={all} onCheckedChange={(v) => setAll(v === true)} />
              All changes
            </label>
            {all ? null : (
              <div className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-md border border-line p-3">
                {EVENT_GROUPS.map((group) => (
                  <div key={group.label} className="flex flex-col gap-2">
                    <p className="text-xs font-medium tracking-wide text-subtle uppercase">{group.label}</p>
                    {group.events.map((e) => (
                      <label key={e.type} className="flex items-center gap-2.5 text-sm text-fg">
                        <Checkbox
                          checked={events.includes(e.type)}
                          onCheckedChange={(v) => toggle(e.type, v === true)}
                        />
                        {e.label}
                      </label>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </fieldset>
        </form>
      )}
    </Dialog>
  );
}

function DetailsDialog({ hook }: { hook: Webhook }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deliveries = useQuery({
    ...orpc.webhooks.deliveries.queryOptions({ input: { id: hook.id } }),
    enabled: open,
  });
  const rotate = useMutation({
    mutationFn: () => client.webhooks.rotateSecret({ id: hook.id }),
    onSuccess: (r) => setSecret(r.secret),
    onError: (failure) =>
      toast.add({ title: "Secret not replaced", description: errorMessage(failure), type: "error" }),
  });
  const remove = useMutation({
    mutationFn: () => client.webhooks.remove({ id: hook.id }),
    onSuccess: () => {
      setOpen(false);
      toast.add({ title: "Webhook deleted" });
      void queryClient.invalidateQueries({ queryKey: listKey() });
    },
    onError: (failure) =>
      toast.add({ title: "Not deleted", description: errorMessage(failure), type: "error" }),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setSecret(null);
          setConfirmDelete(false);
        }
      }}
      trigger={
        <Button size="sm" variant="ghost">
          Details
        </Button>
      }
      title={hook.description || "Webhook"}
      description={<span className="font-mono break-all">{hook.url}</span>}
      footer={
        confirmDelete ? (
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Keep it
            </Button>
            <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              Delete for good
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" className="mr-auto text-danger" onClick={() => setConfirmDelete(true)}>
              Delete
            </Button>
            <Button disabled={rotate.isPending} onClick={() => rotate.mutate()}>
              New secret
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {secret ? (
          <div className="flex flex-col gap-2">
            <CopyField label="New signing secret" value={secret} secret />
            <p className="text-sm text-muted">The old secret stopped working. {SIGNATURE_HELP}</p>
          </div>
        ) : null}
        <div>
          <p className="mb-2 text-sm font-medium text-fg">Recent deliveries</p>
          {!deliveries.data ? (
            <p className="text-sm text-muted">Loading…</p>
          ) : deliveries.data.length === 0 ? (
            <p className="text-sm text-muted">Nothing sent yet.</p>
          ) : (
            <ul className="max-h-72 divide-y divide-line overflow-y-auto border-y border-line">
              {deliveries.data.map((d) => (
                <li key={d.id} className="flex items-baseline gap-3 py-2 text-sm">
                  <Badge tone={d.ok ? "success" : "danger"}>{d.httpStatus ?? "—"}</Badge>
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg">{d.eventType}</span>
                  <span className="truncate text-xs text-muted">
                    {d.httpStatus === null ? (d.error ?? "Failed") : `${d.durationMs} ms`}
                    {d.attempt > 1 ? ` · try ${d.attempt}` : ""}
                  </span>
                  <time
                    className="shrink-0 text-xs text-subtle"
                    dateTime={new Date(d.createdAt).toISOString()}
                  >
                    {timeAgo(d.createdAt)}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Dialog>
  );
}

function WebhookRow({ hook }: { hook: Webhook }) {
  const queryClient = useQueryClient();
  const key = listKey();
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => client.webhooks.update({ id: hook.id, enabled }),
    onMutate: async (enabled) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Webhook[]>(key);
      queryClient.setQueryData<Webhook[]>(key, (rows) =>
        rows?.map((r) => (r.id === hook.id ? { ...r, enabled } : r)),
      );
      return { previous };
    },
    onError: (failure, _v, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(key, ctx.previous);
      toast.add({ title: "Not saved", description: errorMessage(failure), type: "error" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const test = useMutation({
    mutationFn: () => client.webhooks.test({ id: hook.id }),
    onSuccess: (r) =>
      r.ok
        ? toast.add({ title: `Test delivered (${r.status})` })
        : toast.add({
            title: "Test failed",
            description: r.error ?? `The receiver answered ${r.status}.`,
            type: "error",
          }),
    onError: (failure) =>
      toast.add({ title: "Test failed", description: errorMessage(failure), type: "error" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: orpc.webhooks.key() }),
  });

  const failing = !hook.enabled && hook.disabledReason;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="truncate font-mono text-fg">{hook.url.replace(/^https?:\/\//, "")}</span>
          <Badge tone="neutral">{hook.events.length ? `${hook.events.length} events` : "All changes"}</Badge>
          {failing ? <Badge tone="danger">Switched off</Badge> : null}
        </p>
        <p className="mt-0.5 truncate text-sm text-muted">
          {failing
            ? hook.disabledReason
            : [
                hook.description,
                hook.lastDeliveryAt
                  ? `Last delivery ${timeAgo(hook.lastDeliveryAt)}${hook.lastStatus ? ` · ${hook.lastStatus}` : ""}`
                  : "Nothing sent yet",
              ]
                .filter(Boolean)
                .join(" · ")}
        </p>
      </div>
      <Button size="sm" disabled={test.isPending} onClick={() => test.mutate()}>
        Send test
      </Button>
      <DetailsDialog hook={hook} />
      <Switch
        aria-label={hook.enabled ? "Switch webhook off" : "Switch webhook on"}
        checked={hook.enabled}
        onCheckedChange={(on) => toggle.mutate(on)}
      />
    </li>
  );
}

/** Settings › Integrations: the change feed URL for everyone, webhooks for admins. */
export function ChangeFeed({ apiUrl, canManage }: { apiUrl: string; canManage: boolean }) {
  const { data: hooks } = useQuery({ ...orpc.webhooks.list.queryOptions(), enabled: canManage });
  return (
    <div className="flex flex-col gap-5">
      <CopyField label="Poll for changes" value={`${apiUrl}/events`} />
      {canManage ? (
        <div>
          <div className="mb-2 flex items-center justify-between gap-4">
            <p className="text-sm font-medium text-fg">Webhooks</p>
            <AddWebhookDialog />
          </div>
          {!hooks ? (
            <p className="text-sm text-muted">Loading…</p>
          ) : hooks.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-muted">
              <WebhooksLogo size={16} aria-hidden />
              No webhooks yet
            </p>
          ) : (
            <ul className="divide-y divide-line border-y border-line">
              {hooks.map((h) => (
                <WebhookRow key={h.id} hook={h} />
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
