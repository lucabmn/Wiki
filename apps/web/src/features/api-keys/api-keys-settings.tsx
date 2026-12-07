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
import { errorMessage } from "#/components/shell/network-status.tsx";
import {
  type SpaceIds,
  SpaceScopeDialog,
  SpaceScopeField,
  useSpaceSummary,
} from "#/features/access/space-scope.tsx";
import { CopyField } from "#/features/integrations/copy.tsx";
import { NotesScopeBadge } from "#/features/integrations/scope-badges.tsx";
import { SettingsPage, SettingsSection } from "#/features/settings/settings-page.tsx";
import { timeAgo } from "#/lib/format.ts";
import { client, orpc } from "#/lib/orpc.ts";

type ApiKey = Awaited<ReturnType<typeof client.integration.apiKeys.list>>[number];
type Created = Awaited<ReturnType<typeof client.integration.apiKeys.create>>;
type Access = "read" | "write";
type Expiry = "never" | "30" | "90" | "365";

const EXPIRY_OPTIONS: { value: Expiry; label: string }[] = [
  { value: "30", label: "In 30 days" },
  { value: "90", label: "In 90 days" },
  { value: "365", label: "In a year" },
  { value: "never", label: "Never" },
];

const dateFormat = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" });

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
      setError("Give the key a name.");
      return;
    }
    if (spaceIds?.length === 0) {
      setSpacesError("Choose at least one space.");
      return;
    }
    setError(null);
    create.mutate();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={reset}
      trigger={<Button variant="mark">Create key</Button>}
      title={created ? `${created.name} is ready` : "Create API key"}
      description={created ? "Copy it now. It is shown only once." : "The key acts as you."}
      footer={
        created ? (
          <Button variant="primary" onClick={() => reset(false)}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => reset(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="create-api-key" disabled={create.isPending}>
              Create key
            </Button>
          </>
        )
      }
    >
      {created ? (
        <div className="flex flex-col gap-3">
          <CopyField label="API key" value={created.key} secret />
          <p className="text-sm text-muted">
            {created.expiresAt ? `Expires ${dateFormat.format(new Date(created.expiresAt))}` : "No expiry"}
          </p>
        </div>
      ) : (
        <form id="create-api-key" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <Field label="Name" error={error}>
            <Input
              value={name}
              placeholder="Claude Code on my laptop"
              maxLength={60}
              autoComplete="off"
              autoFocus
              onChange={(e) => setName(e.currentTarget.value)}
            />
          </Field>
          <Field label="Access">
            <Select<Access>
              aria-label="Access"
              value={access}
              onValueChange={setAccess}
              options={[
                { value: "read", label: "Read only" },
                ...(canWrite ? [{ value: "write" as const, label: "Read and write" }] : []),
              ]}
            />
          </Field>
          {canNotes ? (
            <label className="flex items-center gap-2.5 text-sm text-fg">
              <Checkbox checked={notes} onCheckedChange={(v) => setNotes(v === true)} />
              <LockKey size={14} weight="bold" aria-hidden className="text-[var(--space-plum)]" />
              Private notes and AI memory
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
          <Field label="Expires">
            <Select<Expiry>
              aria-label="Expires"
              value={expiry}
              onValueChange={setExpiry}
              options={EXPIRY_OPTIONS}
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
    onSuccess: () => toast.add({ title: `${apiKey.name} revoked` }),
    onError: (failure, _v, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(key, ctx.previous);
      toast.add({ title: "Key not revoked", description: errorMessage(failure), type: "error" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button size="sm" aria-label={`Revoke ${apiKey.name}`}>
          Revoke
        </Button>
      }
      title={`Revoke ${apiKey.name}?`}
      description="Anything using it stops working. This cannot be undone."
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => revoke.mutate()}>
            Revoke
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
          <Badge tone={write ? "mark" : "neutral"}>{write ? "Read and write" : "Read only"}</Badge>
          {apiKey.scopes.includes("notes") ? <NotesScopeBadge /> : null}
          {apiKey.spaceIds ? <Badge>{spaces}</Badge> : null}
          {expired ? <Badge tone="danger">Expired</Badge> : null}
        </p>
        <p className="mt-0.5 text-sm text-muted">
          {apiKey.start ? <span className="font-mono">{apiKey.start}…</span> : null}
          {apiKey.start ? " · " : ""}
          {showOwner ? `${apiKey.mine ? "You" : apiKey.ownerName} · ` : ""}
          {apiKey.lastUsedAt ? `Last used ${timeAgo(apiKey.lastUsedAt)}` : "Never used"}
          {" · "}
          {apiKey.expiresAt
            ? `${expired ? "Expired" : "Expires"} ${dateFormat.format(new Date(apiKey.expiresAt))}`
            : "No expiry"}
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
              toast.add({ title: "Spaces saved" });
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
    <SettingsPage title="API keys" actions={<CreateKeyDialog canWrite={canWrite} canNotes={canNotes} />}>
      {status.aiAccessEnabled ? null : (
        <p className="flex items-center gap-2 rounded-md border border-line bg-raised px-3 py-2.5 text-sm text-muted">
          <WarningCircle size={16} className="shrink-0 text-fg" aria-hidden />
          AI access is off. Keys work with the REST API only.
        </p>
      )}
      <SettingsSection title={status.canManage ? "All keys" : "Your keys"}>
        {!keys ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : keys.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Key size={16} aria-hidden />
            No keys yet
          </p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {keys.map((k) => (
              <KeyRow key={k.id} apiKey={k} showOwner={status.canManage} now={now} />
            ))}
          </ul>
        )}
      </SettingsSection>
      <SettingsSection title="Using a key">
        <div className="flex flex-col gap-4">
          <CopyField label="REST API" value={status.openApiUrl.replace(/\/openapi\.json$/, "")} />
          <CopyField label="OpenAPI document" value={status.openApiUrl} />
          <p className="text-sm text-muted">
            Header <code className="font-mono text-[0.92em] text-fg">Authorization: Bearer oct_…</code>
          </p>
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
