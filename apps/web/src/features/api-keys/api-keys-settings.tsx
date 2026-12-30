import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { m } from "@octavo/i18n/messages";
import { Badge } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { Select } from "@octavo/ui/select";
import { toast } from "@octavo/ui/toast";
import { Checkbox } from "@octavo/ui/checkbox";
import { Key, LockKey, WarningCircle } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import {
  type SpaceIds,
  SpaceScopeDialog,
  SpaceScopeField,
  useSpaceSummary,
} from "#/features/access/space-scope.tsx";
import { CopyField } from "#/features/integrations/copy.tsx";
import { NotesScopeBadge } from "#/features/integrations/scope-badges.tsx";
import { ChangeFeed } from "#/features/integrations/webhooks-settings.tsx";
import { SettingsPage, SettingsSection } from "#/features/settings/settings-page.tsx";
import { errorMessage } from "#/lib/errors.ts";
import { dateTimeFormat, timeAgo } from "#/lib/format.ts";
import { client, orpc } from "#/lib/orpc.ts";

type ApiKey = Awaited<ReturnType<typeof client.integration.apiKeys.list>>[number];
type Created = Awaited<ReturnType<typeof client.integration.apiKeys.create>>;
type Access = "read" | "write";
type Expiry = "never" | "30" | "90" | "365";

/** Built while rendering, so the labels follow the reader's language. */
const expiryOptions = (): { value: Expiry; label: string }[] => [
  { value: "30", label: m.api_keys_create_expiry_days({ count: 30 }) },
  { value: "90", label: m.api_keys_create_expiry_days({ count: 90 }) },
  { value: "365", label: m.api_keys_create_expiry_year() },
  { value: "never", label: m.api_keys_create_expiry_never() },
];

const formatDate = (date: Date | string) =>
  dateTimeFormat({ day: "numeric", month: "short", year: "numeric" }).format(new Date(date));

function CreateKeyDialog({ canWrite, canNotes }: { canWrite: boolean; canNotes: boolean }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [access, setAccess] = useState<Access>("read");
  const [notes, setNotes] = useState(false);
  const [expiry, setExpiry] = useState<Expiry>("90");
  const [spaceIds, setSpaceIds] = useState<SpaceIds>(null);
  const [spacesError, setSpacesError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);

  const create = useMutation({
    mutationFn: () =>
      client.integration.apiKeys.create({
        name: name.trim(),
        scopes: [
          "wiki:read",
          ...(access === "write" ? (["wiki:write"] as const) : []),
          ...(notes ? (["notes"] as const) : []),
        ],
        expiresInDays: expiry === "never" ? null : (Number(expiry) as 30 | 90 | 365),
        spaceIds,
      }),
    onSuccess: (key) => {
      setCreated(key);
      void queryClient.invalidateQueries({ queryKey: orpc.integration.apiKeys.list.key() });
    },
    onError: (failure) => setError(errorMessage(failure)),
  });

  function reset(next: boolean) {
    setOpen(next);
    if (!next) {
      setName("");
      setAccess("read");
      setNotes(false);
      setExpiry("90");
      setSpaceIds(null);
      setSpacesError(null);
      setError(null);
      setCreated(null);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError(m.api_keys_create_error_name());
      return;
    }
    if (spaceIds?.length === 0) {
      setSpacesError(m.access_scope_error_none());
      return;
    }
    setError(null);
    create.mutate();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={reset}
      trigger={<Button variant="primary">{m.api_keys_create()}</Button>}
      title={created ? m.api_keys_created_title({ name: created.name }) : m.api_keys_create_title()}
      description={created ? m.api_keys_created_description() : m.api_keys_create_description()}
      footer={
        created ? (
          <Button variant="primary" onClick={() => reset(false)}>
            {m.api_keys_created_done()}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => reset(false)}>
              {m.common_cancel()}
            </Button>
            <Button variant="primary" type="submit" form="create-api-key" disabled={create.isPending}>
              {m.api_keys_create()}
            </Button>
          </>
        )
      }
    >
      {created ? (
        <div className="flex flex-col gap-3">
          <CopyField label={m.api_keys_created_field_key()} value={created.key} secret />
          <p className="text-sm text-muted">
            {created.expiresAt
              ? m.api_keys_expires_on({ date: formatDate(created.expiresAt) })
              : m.api_keys_no_expiry()}
          </p>
        </div>
      ) : (
        <form id="create-api-key" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <Field label={m.api_keys_create_field_name()} error={error}>
            <Input
              value={name}
              placeholder={m.api_keys_create_field_name_placeholder()}
              maxLength={60}
              autoComplete="off"
              autoFocus
              onChange={(e) => setName(e.currentTarget.value)}
            />
          </Field>
          <Field label={m.api_keys_create_field_access()}>
            <Select<Access>
              aria-label={m.api_keys_create_field_access()}
              value={access}
              onValueChange={setAccess}
              options={[
                { value: "read", label: m.api_keys_access_read() },
                ...(canWrite ? [{ value: "write" as const, label: m.api_keys_access_write() }] : []),
              ]}
            />
          </Field>
          {canNotes ? (
            <label className="flex items-center gap-2.5 text-sm text-fg">
              <Checkbox checked={notes} onCheckedChange={(v) => setNotes(v === true)} />
              <LockKey size={14} weight="bold" aria-hidden className="text-[var(--space-plum)]" />
              {m.api_keys_create_field_notes()}
            </label>
          ) : null}
          <SpaceScopeField
            value={spaceIds}
            error={spacesError}
            onChange={(next) => {
              setSpacesError(null);
              setSpaceIds(next);
            }}
          />
          <Field label={m.api_keys_create_field_expires()}>
            <Select<Expiry>
              aria-label={m.api_keys_create_field_expires()}
              value={expiry}
              onValueChange={setExpiry}
              options={expiryOptions()}
            />
          </Field>
        </form>
      )}
    </Dialog>
  );
}

function RevokeButton({ apiKey }: { apiKey: ApiKey }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const key = orpc.integration.apiKeys.list.queryKey();
  const revoke = useMutation({
    mutationFn: () => client.integration.apiKeys.revoke({ id: apiKey.id }),
    onMutate: async () => {
      setOpen(false);
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<ApiKey[]>(key);
      queryClient.setQueryData<ApiKey[]>(key, (rows) => rows?.filter((r) => r.id !== apiKey.id));
      return { previous };
    },
    onSuccess: () => toast.add({ title: m.api_keys_revoke_toast_revoked({ name: apiKey.name }) }),
    onError: (failure, _v, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(key, ctx.previous);
      toast.add({
        title: m.api_keys_revoke_toast_not_revoked(),
        description: errorMessage(failure),
        type: "error",
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button size="sm" aria-label={m.api_keys_revoke_aria({ name: apiKey.name })}>
          {m.api_keys_revoke()}
        </Button>
      }
      title={m.api_keys_revoke_title({ name: apiKey.name })}
      description={m.api_keys_revoke_description()}
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            {m.common_cancel()}
          </Button>
          <Button variant="danger" onClick={() => revoke.mutate()}>
            {m.api_keys_revoke()}
          </Button>
        </>
      }
    />
  );
}

function KeyRow({ apiKey, showOwner, now }: { apiKey: ApiKey; showOwner: boolean; now: number }) {
  const queryClient = useQueryClient();
  const write = apiKey.scopes.includes("wiki:write");
  const expired = apiKey.expiresAt ? new Date(apiKey.expiresAt).getTime() < now : false;
  const spaces = useSpaceSummary(apiKey.spaceIds);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
          {apiKey.name}
          <Badge tone={write ? "mark" : "neutral"}>
            {write ? m.api_keys_access_write() : m.api_keys_access_read()}
          </Badge>
          {apiKey.scopes.includes("notes") ? <NotesScopeBadge /> : null}
          {apiKey.spaceIds ? <Badge>{spaces}</Badge> : null}
          {expired ? <Badge tone="danger">{m.api_keys_expired()}</Badge> : null}
        </p>
        <p className="mt-0.5 text-sm text-muted">
          {apiKey.start ? <span className="font-mono">{apiKey.start}…</span> : null}
          {apiKey.start ? " · " : ""}
          {showOwner ? `${apiKey.mine ? m.api_keys_owner_you() : apiKey.ownerName} · ` : ""}
          {apiKey.lastUsedAt
            ? m.api_keys_last_used({ when: timeAgo(apiKey.lastUsedAt) })
            : m.api_keys_never_used()}
          {" · "}
          {!apiKey.expiresAt
            ? m.api_keys_no_expiry()
            : expired
              ? m.api_keys_expired_on({ date: formatDate(apiKey.expiresAt) })
              : m.api_keys_expires_on({ date: formatDate(apiKey.expiresAt) })}
        </p>
      </div>
      <div className="flex gap-2">
        {apiKey.mine ? (
          <SpaceScopeDialog
            name={apiKey.name}
            value={apiKey.spaceIds}
            onSave={async (spaceIds) => {
              await client.integration.apiKeys.update({ id: apiKey.id, spaceIds });
              await queryClient.invalidateQueries({ queryKey: orpc.integration.apiKeys.list.key() });
              toast.add({ title: m.api_keys_toast_spaces_saved() });
            }}
          />
        ) : null}
        <RevokeButton apiKey={apiKey} />
      </div>
    </li>
  );
}

export function ApiKeysSettings() {
  const { data: status } = useSuspenseQuery(orpc.integration.status.queryOptions());
  const { data: keys } = useQuery(orpc.integration.apiKeys.list.queryOptions());
  const canWrite = status.keyScopes.includes("wiki:write");
  const canNotes = status.keyScopes.includes("notes");
  const [now] = useState(() => Date.now());
  return (
    <SettingsPage
      title={m.api_keys_title()}
      actions={<CreateKeyDialog canWrite={canWrite} canNotes={canNotes} />}
    >
      {status.aiAccessEnabled ? null : (
        <p className="flex items-center gap-2 rounded-md border border-line bg-raised px-3 py-2.5 text-sm text-muted">
          <WarningCircle size={16} className="shrink-0 text-fg" aria-hidden />
          {m.api_keys_ai_access_off()}
        </p>
      )}
      <SettingsSection title={status.canManage ? m.api_keys_list_all() : m.api_keys_list_yours()}>
        {!keys ? (
          <p className="text-sm text-muted">{m.common_loading()}</p>
        ) : keys.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Key size={16} aria-hidden />
            {m.api_keys_empty()}
          </p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {keys.map((k) => (
              <KeyRow key={k.id} apiKey={k} showOwner={status.canManage} now={now} />
            ))}
          </ul>
        )}
      </SettingsSection>
      <SettingsSection title={m.api_keys_usage_title()}>
        <div className="flex flex-col gap-4">
          <CopyField label="REST API" value={status.openApiUrl.replace(/\/openapi\.json$/, "")} />
          <CopyField label={m.api_keys_usage_openapi()} value={status.openApiUrl} />
          <p className="text-sm text-muted">
            <ParaglideMessage
              message={m.api_keys_usage_header}
              inputs={{ header: "Authorization: Bearer oct_…" }}
              markup={{
                code: ({ children }) => <code className="font-mono text-[0.92em] text-fg">{children}</code>,
              }}
            />
          </p>
        </div>
      </SettingsSection>
      {status.canManage ? (
        <SettingsSection title={m.integrations_section_change_feed()}>
          <ChangeFeed apiUrl={status.openApiUrl.replace(/\/openapi\.json$/, "")} canManage />
        </SettingsSection>
      ) : null}
    </SettingsPage>
  );
}
