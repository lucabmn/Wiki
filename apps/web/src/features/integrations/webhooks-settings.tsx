import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { m } from "@octavo/i18n/messages";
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
import { errorMessage } from "#/lib/errors.ts";
import { numberFormat, timeAgo } from "#/lib/format.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { CopyField } from "./copy.tsx";

type Webhook = Awaited<ReturnType<typeof client.webhooks.list>>[number];
type EventType = NonNullable<Parameters<typeof client.webhooks.create>[0]["events"]>[number];

const EVENT_GROUPS: {
  id: string;
  label: () => string;
  events: { type: EventType; label: () => string }[];
}[] = [
  {
    id: "pages",
    label: m.integrations_webhook_group_pages,
    events: [
      { type: "page.created", label: m.integrations_webhook_event_page_created },
      { type: "page.updated", label: m.integrations_webhook_event_page_updated },
      { type: "page.moved", label: m.integrations_webhook_event_page_moved },
      { type: "page.published", label: m.integrations_webhook_event_page_published },
      { type: "page.trashed", label: m.integrations_webhook_event_page_trashed },
      { type: "page.restored", label: m.integrations_webhook_event_page_restored },
      { type: "page.deleted", label: m.integrations_webhook_event_page_deleted },
    ],
  },
  {
    id: "spaces",
    label: m.integrations_webhook_group_spaces,
    events: [
      { type: "space.created", label: m.integrations_webhook_event_space_created },
      { type: "space.updated", label: m.integrations_webhook_event_space_updated },
      { type: "space.access_changed", label: m.integrations_webhook_event_space_access_changed },
      { type: "space.archived", label: m.integrations_webhook_event_space_archived },
    ],
  },
];

function SignatureHelp() {
  return (
    <ParaglideMessage
      message={m.integrations_webhook_signature_help}
      inputs={{ header: "Octavo-Signature: t=…,v1=…", payload: "{t}.{body}" }}
      markup={{
        code: ({ children }) => <code className="font-mono text-[0.92em] text-fg">{children}</code>,
      }}
    />
  );
}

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
    if (!/^https?:\/\//i.test(url.trim())) return setError(m.integrations_webhook_error_url());
    if (!all && events.length === 0) return setError(m.integrations_webhook_error_events());
    setError(null);
    create.mutate();
  }

  const toggle = (type: EventType, on: boolean) =>
    setEvents((list) => (on ? [...list, type] : list.filter((t) => t !== type)));

  return (
    <Dialog
      open={open}
      onOpenChange={reset}
      trigger={<Button size="sm">{m.integrations_webhook_add()}</Button>}
      title={secret ? m.integrations_webhook_added_title() : m.integrations_webhook_add()}
      description={
        secret ? m.integrations_webhook_added_description() : m.integrations_webhook_add_description()
      }
      footer={
        secret ? (
          <Button variant="primary" onClick={() => reset(false)}>
            {m.integrations_webhook_done()}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => reset(false)}>
              {m.common_cancel()}
            </Button>
            <Button variant="primary" type="submit" form="add-webhook" disabled={create.isPending}>
              {m.integrations_webhook_add()}
            </Button>
          </>
        )
      }
    >
      {secret ? (
        <div className="flex flex-col gap-3">
          <CopyField label={m.integrations_webhook_secret_label()} value={secret} secret />
          <p className="text-sm text-muted">
            <SignatureHelp />
          </p>
        </div>
      ) : (
        <form id="add-webhook" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <Field label={m.integrations_webhook_field_url()} error={error}>
            <Input
              value={url}
              type="url"
              placeholder="https://ai.example.com/hooks/octavo"
              autoComplete="off"
              autoFocus
              onChange={(e) => setUrl(e.currentTarget.value)}
            />
          </Field>
          <Field label={m.integrations_webhook_field_note()}>
            <Input
              value={description}
              placeholder={m.integrations_webhook_field_note_placeholder()}
              maxLength={200}
              autoComplete="off"
              onChange={(e) => setDescription(e.currentTarget.value)}
            />
          </Field>
          <fieldset className="flex flex-col gap-2.5">
            <legend className="mb-1.5 text-sm font-medium text-fg">
              {m.integrations_webhook_events_legend()}
            </legend>
            <label className="flex items-center gap-2.5 text-sm text-fg">
              <Checkbox checked={all} onCheckedChange={(v) => setAll(v === true)} />
              {m.integrations_webhook_events_all()}
            </label>
            {all ? null : (
              <div className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-md border border-line p-3">
                {EVENT_GROUPS.map((group) => (
                  <div key={group.id} className="flex flex-col gap-2">
                    <p className="text-xs font-medium tracking-wide text-subtle uppercase">{group.label()}</p>
                    {group.events.map((e) => (
                      <label key={e.type} className="flex items-center gap-2.5 text-sm text-fg">
                        <Checkbox
                          checked={events.includes(e.type)}
                          onCheckedChange={(v) => toggle(e.type, v === true)}
                        />
                        {e.label()}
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
      toast.add({
        title: m.integrations_webhook_toast_secret_failed(),
        description: errorMessage(failure),
        type: "error",
      }),
  });
  const remove = useMutation({
    mutationFn: () => client.webhooks.remove({ id: hook.id }),
    onSuccess: () => {
      setOpen(false);
      toast.add({ title: m.integrations_webhook_toast_deleted() });
      void queryClient.invalidateQueries({ queryKey: listKey() });
    },
    onError: (failure) =>
      toast.add({
        title: m.integrations_webhook_toast_not_deleted(),
        description: errorMessage(failure),
        type: "error",
      }),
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
          {m.integrations_webhook_details()}
        </Button>
      }
      title={hook.description || m.integrations_webhook_fallback_title()}
      description={<span className="font-mono break-all">{hook.url}</span>}
      footer={
        confirmDelete ? (
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              {m.integrations_webhook_delete_keep()}
            </Button>
            <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {m.integrations_webhook_delete_confirm()}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" className="mr-auto text-danger" onClick={() => setConfirmDelete(true)}>
              {m.integrations_webhook_delete()}
            </Button>
            <Button disabled={rotate.isPending} onClick={() => rotate.mutate()}>
              {m.integrations_webhook_new_secret()}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {secret ? (
          <div className="flex flex-col gap-2">
            <CopyField label={m.integrations_webhook_secret_new_label()} value={secret} secret />
            <p className="text-sm text-muted">
              {m.integrations_webhook_secret_replaced()} <SignatureHelp />
            </p>
          </div>
        ) : null}
        <div>
          <p className="mb-2 text-sm font-medium text-fg">{m.integrations_webhook_deliveries_heading()}</p>
          {!deliveries.data ? (
            <p className="text-sm text-muted">{m.common_loading()}</p>
          ) : deliveries.data.length === 0 ? (
            <p className="text-sm text-muted">{m.integrations_webhook_deliveries_empty()}</p>
          ) : (
            <ul className="max-h-72 divide-y divide-line overflow-y-auto border-y border-line">
              {deliveries.data.map((d) => (
                <li key={d.id} className="flex items-baseline gap-3 py-2 text-sm">
                  <Badge tone={d.ok ? "success" : "danger"}>{d.httpStatus ?? "—"}</Badge>
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg">{d.eventType}</span>
                  <span className="truncate text-xs text-muted">
                    {[
                      d.httpStatus === null
                        ? (d.error ?? m.integrations_webhook_delivery_failed())
                        : numberFormat({ style: "unit", unit: "millisecond" }).format(d.durationMs),
                      d.attempt > 1 ? m.integrations_webhook_delivery_attempt({ attempt: d.attempt }) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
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
      toast.add({
        title: m.integrations_webhook_toast_not_saved(),
        description: errorMessage(failure),
        type: "error",
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const test = useMutation({
    mutationFn: () => client.webhooks.test({ id: hook.id }),
    onSuccess: (r) =>
      r.ok
        ? toast.add({ title: m.integrations_webhook_toast_test_delivered({ status: r.status ?? "" }) })
        : toast.add({
            title: m.integrations_webhook_toast_test_failed(),
            description: r.error ?? m.integrations_webhook_test_answer({ status: r.status ?? "" }),
            type: "error",
          }),
    onError: (failure) =>
      toast.add({
        title: m.integrations_webhook_toast_test_failed(),
        description: errorMessage(failure),
        type: "error",
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: orpc.webhooks.key() }),
  });

  const failing = !hook.enabled && hook.disabledReason;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="truncate font-mono text-fg">{hook.url.replace(/^https?:\/\//, "")}</span>
          <Badge tone="neutral">
            {hook.events.length
              ? m.integrations_webhook_events_count({ count: hook.events.length })
              : m.integrations_webhook_events_all()}
          </Badge>
          {failing ? <Badge tone="danger">{m.integrations_webhook_switched_off()}</Badge> : null}
        </p>
        <p className="mt-0.5 truncate text-sm text-muted">
          {failing
            ? hook.disabledReason
            : [
                hook.description,
                ...(hook.lastDeliveryAt
                  ? [
                      m.integrations_webhook_last_delivery({ when: timeAgo(hook.lastDeliveryAt) }),
                      hook.lastStatus,
                    ]
                  : [m.integrations_webhook_never_sent()]),
              ]
                .filter(Boolean)
                .join(" · ")}
        </p>
      </div>
      <Button size="sm" disabled={test.isPending} onClick={() => test.mutate()}>
        {m.integrations_webhook_send_test()}
      </Button>
      <DetailsDialog hook={hook} />
      <Switch
        aria-label={
          hook.enabled ? m.integrations_webhook_switch_off_aria() : m.integrations_webhook_switch_on_aria()
        }
        checked={hook.enabled}
        onCheckedChange={(on) => toggle.mutate(on)}
      />
    </li>
  );
}

/** Settings › API & webhooks: the change feed URL for everyone, webhooks for admins. */
export function ChangeFeed({ apiUrl, canManage }: { apiUrl: string; canManage: boolean }) {
  const { data: hooks } = useQuery({ ...orpc.webhooks.list.queryOptions(), enabled: canManage });
  return (
    <div className="flex flex-col gap-5">
      <CopyField label={m.integrations_feed_poll_label()} value={`${apiUrl}/events`} />
      {canManage ? (
        <div>
          <div className="mb-2 flex items-center justify-between gap-4">
            <p className="text-sm font-medium text-fg">{m.integrations_webhooks_heading()}</p>
            <AddWebhookDialog />
          </div>
          {!hooks ? (
            <p className="text-sm text-muted">{m.common_loading()}</p>
          ) : hooks.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-muted">
              <WebhooksLogo size={16} aria-hidden />
              {m.integrations_webhooks_empty()}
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
