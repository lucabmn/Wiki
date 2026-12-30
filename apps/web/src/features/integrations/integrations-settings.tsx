import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { MEMORY_RETENTION_MAX_MONTHS } from "@octavo/core/memory-options";
import { m } from "@octavo/i18n/messages";
import { Badge } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { Select } from "@octavo/ui/select";
import { Switch } from "@octavo/ui/switch";
import { toast } from "@octavo/ui/toast";
import { Plugs, WarningCircle } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useState } from "react";
import { SpaceScopeDialog, useSpaceSummary } from "#/features/access/space-scope.tsx";
import { SettingsPage, SettingsSection } from "#/features/settings/settings-page.tsx";
import { timeAgo } from "#/lib/format.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { sinceLabel } from "#/features/notes/memory-params.ts";
import { errorMessage } from "#/lib/errors.ts";
import { ConnectGuides } from "./connect-guides.tsx";
import { NotesScopeBadge } from "./scope-badges.tsx";
import { ChangeFeed } from "./webhooks-settings.tsx";

type Status = Awaited<ReturnType<typeof client.integration.status>>;
type Connection = Awaited<ReturnType<typeof client.integration.connections>>[number];
type Activity = Awaited<ReturnType<typeof client.integration.activity>>[number];

function DisconnectButton({ connection }: { connection: Connection }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const key = orpc.integration.connections.queryKey();
  const revoke = useMutation({
    mutationFn: () =>
      client.integration.revokeConnection({ clientId: connection.clientId, userId: connection.userId }),
    onSuccess: () => {
      setOpen(false);
      queryClient.setQueryData<Connection[]>(key, (rows) =>
        rows?.filter((r) => !(r.clientId === connection.clientId && r.userId === connection.userId)),
      );
      toast.add({ title: m.integrations_disconnect_toast_done({ client: connection.clientName }) });
      void queryClient.invalidateQueries({ queryKey: orpc.integration.key() });
    },
    onError: (error) =>
      toast.add({
        title: m.integrations_disconnect_toast_failed(),
        description: errorMessage(error),
        type: "error",
      }),
  });
  const names = { client: connection.clientName, user: connection.userName };
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button
          size="sm"
          aria-label={
            connection.mine
              ? m.integrations_disconnect_aria_mine(names)
              : m.integrations_disconnect_aria_other(names)
          }
        >
          {m.integrations_disconnect()}
        </Button>
      }
      title={m.integrations_disconnect_title(names)}
      description={
        connection.mine
          ? m.integrations_disconnect_description_mine()
          : m.integrations_disconnect_description_other(names)
      }
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            {m.common_cancel()}
          </Button>
          <Button variant="danger" disabled={revoke.isPending} onClick={() => revoke.mutate()}>
            {m.integrations_disconnect()}
          </Button>
        </>
      }
    />
  );
}

/** The connected clients; `showOwner` for the admins' list of everyone's. */
export function Connections({ showOwner }: { showOwner: boolean }) {
  const { data } = useQuery(orpc.integration.connections.queryOptions());
  const connections = showOwner ? data : data?.filter((c) => c.mine);
  if (!connections) return <p className="text-sm text-muted">{m.common_loading()}</p>;
  if (connections.length === 0) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted">
        <Plugs size={16} aria-hidden />
        {m.integrations_connections_empty()}
      </p>
    );
  }
  return (
    <ul className="divide-y divide-line border-y border-line">
      {connections.map((c) => (
        <ConnectionRow key={`${c.clientId}:${c.userId}`} connection={c} showOwner={showOwner} />
      ))}
    </ul>
  );
}

function ConnectionRow({ connection: c, showOwner }: { connection: Connection; showOwner: boolean }) {
  const queryClient = useQueryClient();
  const spaces = useSpaceSummary(c.spaceIds);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-60">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
          {c.clientName}
          <Badge tone={c.scopes.includes("wiki:write") ? "mark" : "neutral"}>
            {c.scopes.includes("wiki:write")
              ? m.integrations_connection_read_write()
              : m.integrations_connection_read_only()}
          </Badge>
          {c.scopes.includes("notes") ? <NotesScopeBadge /> : null}
          {c.spaceIds ? <Badge>{spaces}</Badge> : null}
        </p>
        <p className="mt-0.5 text-sm text-muted">
          {[
            showOwner ? (c.mine ? m.integrations_connection_owner_you() : c.userName) : null,
            c.redirectHost,
            c.lastUsedAt
              ? m.integrations_connection_last_used({ when: timeAgo(c.lastUsedAt) })
              : m.integrations_connection_unused({ when: timeAgo(c.connectedAt) }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <div className="flex gap-2">
        {c.mine || showOwner ? (
          <SpaceScopeDialog
            name={c.clientName}
            value={c.spaceIds}
            onSave={async (spaceIds) => {
              await client.integration.setConnectionSpaces({
                clientId: c.clientId,
                userId: c.userId,
                spaceIds,
              });
              await queryClient.invalidateQueries({ queryKey: orpc.integration.connections.key() });
              toast.add({ title: m.integrations_connection_toast_spaces_saved() });
            }}
          />
        ) : null}
        <DisconnectButton connection={c} />
      </div>
    </li>
  );
}

/** One switch row. Further AI settings for this page are added as more of these. */
export function Setting({
  title,
  description,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  description: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange?: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-6 py-4">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-fg">
          {title}
        </label>
        <p id={`${id}-d`} className="mt-0.5 max-w-prose text-sm text-muted">
          {description}
        </p>
      </div>
      <Switch
        id={id}
        aria-describedby={`${id}-d`}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onChange?.(value)}
        className="mt-0.5"
      />
    </div>
  );
}

/** A row like `Setting`, with a choice instead of a switch. */
function ChoiceSetting<T extends string>({
  title,
  description,
  value,
  options,
  disabled,
  onChange,
}: {
  title: string;
  description: ReactNode;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p id={id} className="text-sm font-medium text-fg">
          {title}
        </p>
        <p id={`${id}-d`} className="mt-0.5 max-w-prose text-sm text-muted">
          {description}
        </p>
      </div>
      <Select<T>
        aria-label={title}
        value={value}
        options={options}
        disabled={disabled}
        onValueChange={onChange}
        className="shrink-0 sm:w-44 [@media(pointer:coarse)]:h-10"
      />
    </div>
  );
}

type Workspace = Awaited<ReturnType<typeof client.workspace.get>>;
const NO_CAP = "none";
const capOptions = () => [
  { value: NO_CAP, label: m.integrations_memory_cap_none() },
  ...MEMORY_RETENTION_MAX_MONTHS.map((months) => ({
    value: String(months),
    label: m.integrations_memory_cap_months({ count: months }),
  })),
];

type CapPreview = Awaited<ReturnType<typeof client.workspace.retentionCapPreview>>;

/** Asks before a lower cap deletes entries: how many, of how many people, and from when. */
function CapConfirm({
  months,
  preview,
  error,
  retrying,
  onRetry,
  onConfirm,
  onCancel,
}: {
  months: number;
  preview?: CapPreview;
  error?: unknown;
  retrying: boolean;
  onRetry: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title={m.integrations_memory_cap_confirm_title({ count: months })}
      description={
        error
          ? m.integrations_memory_cap_confirm_error({ reason: errorMessage(error) })
          : preview
            ? m.integrations_memory_cap_confirm_deletes({
                entries: preview.entries,
                people: preview.people,
                date: sinceLabel(preview.deleteOn),
              })
            : undefined
      }
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            {m.common_cancel()}
          </Button>
          {error ? (
            <Button disabled={retrying} onClick={onRetry}>
              {retrying ? m.integrations_memory_cap_confirm_checking() : m.common_try_again()}
            </Button>
          ) : (
            <Button variant="danger" onClick={onConfirm}>
              {m.integrations_memory_cap_confirm_set({ count: months })}
            </Button>
          )}
        </>
      }
    />
  );
}

/** The workspace's AI memory defaults: what applies to people who have not chosen, and the retention cap. */
function MemoryDefaults({ manage, enabled }: { manage: boolean; enabled: boolean }) {
  const queryClient = useQueryClient();
  const { data: workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions());
  const key = orpc.workspace.get.queryKey();
  // A cap lower than the saved one (or a first cap) can delete entries: preview it before saving.
  const [asking, setAsking] = useState<{ months: number; preview?: CapPreview; error?: unknown } | null>(
    null,
  );
  const check = useMutation({
    mutationFn: (months: number) =>
      client.workspace.retentionCapPreview({ memoryRetentionMaxMonths: months }),
    onSuccess: (preview, months) => {
      if (preview.entries > 0) setAsking({ months, preview });
      else {
        setAsking(null);
        update.mutate({ memoryRetentionMaxMonths: months });
      }
    },
    onError: (error, months) => setAsking({ months, error }),
  });
  const chooseCap = (months: number | null) => {
    const saved = workspace.memoryRetentionMaxMonths;
    if (months !== null && (saved === null || months < saved)) check.mutate(months);
    else update.mutate({ memoryRetentionMaxMonths: months });
  };
  const update = useMutation({
    mutationFn: (patch: Partial<Pick<Workspace, "aiMemoryDefault" | "memoryRetentionMaxMonths">>) =>
      client.workspace.update(patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Workspace>(key);
      queryClient.setQueryData<Workspace>(key, (w) => (w ? { ...w, ...patch } : w));
      return { previous };
    },
    onError: (error, _patch, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(key, ctx.previous);
      toast.add({
        title: m.integrations_setting_toast_not_saved(),
        description: errorMessage(error),
        type: "error",
      });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: orpc.workspace.key() });
      void queryClient.invalidateQueries({ queryKey: orpc.notes.settings.key() });
    },
  });
  const disabled = !manage || !enabled;
  return (
    <>
      <ChoiceSetting
        title={m.integrations_memory_default_title()}
        description={m.integrations_memory_default_description()}
        value={workspace.aiMemoryDefault}
        options={[
          { value: "ask", label: m.integrations_memory_default_ask() },
          { value: "on", label: m.integrations_memory_default_on() },
        ]}
        disabled={disabled}
        onChange={(aiMemoryDefault) => update.mutate({ aiMemoryDefault })}
      />
      <ChoiceSetting
        title={m.integrations_memory_cap_title()}
        description={
          check.isPending ? m.integrations_memory_cap_checking() : m.integrations_memory_cap_description()
        }
        value={
          workspace.memoryRetentionMaxMonths === null ? NO_CAP : String(workspace.memoryRetentionMaxMonths)
        }
        options={capOptions()}
        disabled={disabled || check.isPending}
        onChange={(value) => chooseCap(value === NO_CAP ? null : Number(value))}
      />
      {asking ? (
        <CapConfirm
          {...asking}
          retrying={check.isPending}
          onRetry={() => check.mutate(asking.months)}
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            update.mutate({ memoryRetentionMaxMonths: asking.months });
            setAsking(null);
          }}
        />
      ) : null}
    </>
  );
}

function AiSwitches({ status }: { status: Status }) {
  const queryClient = useQueryClient();
  const key = orpc.integration.status.queryKey();
  const update = useMutation({
    mutationFn: (patch: {
      aiAccessEnabled?: boolean;
      aiWriteEnabled?: boolean;
      aiWriteReview?: boolean;
      aiMemoryEnabled?: boolean;
    }) => client.workspace.update(patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Status>(key);
      queryClient.setQueryData<Status>(key, (s) => (s ? { ...s, ...patch } : s));
      return { previous };
    },
    onError: (error, _patch, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(key, ctx.previous);
      toast.add({
        title: m.integrations_setting_toast_not_saved(),
        description: errorMessage(error),
        type: "error",
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: orpc.workspace.key() }),
  });
  const manage = status.canManage;
  return (
    <div className="divide-y divide-line border-y border-line">
      <Setting
        title={m.integrations_setting_access_title()}
        description={m.integrations_setting_access_description()}
        checked={status.aiAccessEnabled}
        disabled={!manage}
        onChange={(aiAccessEnabled) => update.mutate({ aiAccessEnabled })}
      />
      <Setting
        title={m.integrations_setting_write_title()}
        description={m.integrations_setting_write_description()}
        checked={status.aiAccessEnabled && status.aiWriteEnabled}
        disabled={!manage || !status.aiAccessEnabled}
        onChange={(aiWriteEnabled) => update.mutate({ aiWriteEnabled })}
      />
      <Setting
        title={m.integrations_setting_review_title()}
        description={
          <ParaglideMessage
            message={m.integrations_setting_review_description}
            markup={{
              link: ({ children }) => (
                <Link to="/inbox" className="text-fg underline-offset-2 hover:underline">
                  {children}
                </Link>
              ),
            }}
          />
        }
        checked={status.aiAccessEnabled && status.aiWriteEnabled && status.aiWriteReview}
        disabled={!manage || !status.aiAccessEnabled || !status.aiWriteEnabled}
        onChange={(aiWriteReview) => update.mutate({ aiWriteReview })}
      />
      <Setting
        title={m.nav_memory()}
        description={m.integrations_setting_memory_description()}
        checked={status.aiAccessEnabled && status.aiMemoryEnabled}
        disabled={!manage || !status.aiAccessEnabled}
        onChange={(aiMemoryEnabled) => update.mutate({ aiMemoryEnabled })}
      />
      <MemoryDefaults manage={manage} enabled={status.aiAccessEnabled && status.aiMemoryEnabled} />
      {manage ? null : <p className="py-3 text-sm text-muted">{m.integrations_setting_admins_only()}</p>}
    </div>
  );
}

// One sentence per action and outcome; each has a variant with and without the name of its target.
type TargetSentence = typeof m.integrations_activity_fetch;
const SENTENCES: Record<
  string,
  { done: TargetSentence; refused: TargetSentence; proposed?: TargetSentence }
> = {
  "ai.fetch": { done: m.integrations_activity_fetch, refused: m.integrations_activity_fetch_refused },
  "ai.list_pages": {
    done: m.integrations_activity_list_pages,
    refused: m.integrations_activity_list_pages_refused,
  },
  "ai.use_skill": {
    done: m.integrations_activity_use_skill,
    refused: m.integrations_activity_use_skill_refused,
  },
  "ai.page_create": {
    done: m.integrations_activity_page_create,
    refused: m.integrations_activity_page_create_refused,
    proposed: m.integrations_activity_page_create_proposed,
  },
  "ai.page_update": {
    done: m.integrations_activity_page_update,
    refused: m.integrations_activity_page_update_refused,
    proposed: m.integrations_activity_page_update_proposed,
  },
};

const actor = ({ children }: { children?: ReactNode }) => (
  <span className="font-medium text-fg">{children}</span>
);

function describe(row: Activity): ReactNode {
  const refused = row.metadata.outcome !== undefined && row.metadata.outcome !== "ok";
  const linked = row.targetType === "page" && row.targetId && row.metadata.outcome === "ok";
  const target = ({ children }: { children?: ReactNode }) =>
    linked && row.targetId ? (
      <Link
        to="/pages/$pageId"
        params={{ pageId: row.targetId }}
        className="text-fg underline-offset-2 hover:underline"
      >
        {children}
      </Link>
    ) : (
      children
    );
  const inputs = {
    actor: row.actorLabel,
    target: row.targetLabel ?? "",
    named: row.targetLabel ? "yes" : "no",
  };

  if (row.action === "ai.search") {
    const query = row.metadata.query;
    if (typeof query === "string") {
      const message: typeof m.integrations_activity_search_query = refused
        ? m.integrations_activity_search_query_refused
        : m.integrations_activity_search_query;
      return (
        <ParaglideMessage message={message} inputs={{ actor: row.actorLabel, query }} markup={{ actor }} />
      );
    }
    const message: typeof m.integrations_activity_search = refused
      ? m.integrations_activity_search_refused
      : m.integrations_activity_search;
    return <ParaglideMessage message={message} inputs={{ actor: row.actorLabel }} markup={{ actor }} />;
  }
  if (row.action === "ai.list_spaces") {
    const message: typeof m.integrations_activity_list_spaces = refused
      ? m.integrations_activity_list_spaces_refused
      : m.integrations_activity_list_spaces;
    return <ParaglideMessage message={message} inputs={{ actor: row.actorLabel }} markup={{ actor }} />;
  }
  if (!refused && (row.action === "ai.company_context" || row.action === "ai.report_gap")) {
    const message: typeof m.integrations_activity_company_context =
      row.action === "ai.report_gap"
        ? m.integrations_activity_report_gap
        : m.integrations_activity_company_context;
    return <ParaglideMessage message={message} inputs={{ actor: row.actorLabel }} markup={{ actor }} />;
  }
  const sentences = SENTENCES[row.action];
  if (sentences) {
    const message =
      (row.metadata.proposal === true && !refused ? sentences.proposed : undefined) ??
      (refused ? sentences.refused : sentences.done);
    return <ParaglideMessage message={message} inputs={inputs} markup={{ actor, target }} />;
  }
  // An action without a sentence of its own shows its identifier.
  return (
    <ParaglideMessage
      message={m.integrations_activity_other}
      inputs={{ ...inputs, action: row.action.replace(/^ai\./, "").replace(/_/g, " ") }}
      markup={{ actor, target }}
    />
  );
}

function RecentActivity() {
  const { data: rows } = useQuery(orpc.integration.activity.queryOptions({ input: { limit: 20 } }));
  if (!rows) return <p className="text-sm text-muted">{m.common_loading()}</p>;
  if (rows.length === 0) return <p className="text-sm text-muted">{m.integrations_activity_empty()}</p>;
  return (
    <>
      <ul className="divide-y divide-line border-y border-line">
        {rows.map((row) => (
          <li
            key={row.id}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 text-sm"
          >
            <p className="min-w-0 flex-1 basis-64 text-muted">
              {describe(row)}
              {row.metadata.outcome && row.metadata.outcome !== "ok" ? (
                <Badge tone="danger" className="ml-2">
                  {m.integrations_activity_refused()}
                </Badge>
              ) : null}
            </p>
            <time dateTime={new Date(row.createdAt).toISOString()} className="shrink-0 text-xs text-subtle">
              {timeAgo(row.createdAt)}
            </time>
          </li>
        ))}
      </ul>
    </>
  );
}

export function IntegrationsSettings() {
  const { data: status } = useSuspenseQuery(orpc.integration.status.queryOptions());
  return (
    <SettingsPage title={m.integrations_title()}>
      <SettingsSection title={m.integrations_section_connect()}>
        {status.aiAccessEnabled ? null : (
          <p className="mb-5 flex items-center gap-2 rounded-md border border-line bg-raised px-3 py-2.5 text-sm text-muted">
            <WarningCircle size={16} className="shrink-0 text-fg" aria-hidden />
            {status.canManage ? m.integrations_access_off_manage() : m.integrations_access_off_ask()}
          </p>
        )}
        <ConnectGuides mcpUrl={status.mcpUrl} openApiUrl={status.openApiUrl} oauth={status.oauthAvailable} />
      </SettingsSection>

      <SettingsSection
        title={
          status.canManage ? m.integrations_section_clients_all() : m.integrations_section_clients_mine()
        }
      >
        <Connections showOwner={status.canManage} />
      </SettingsSection>

      <SettingsSection title={m.integrations_section_permissions()}>
        <AiSwitches status={status} />
      </SettingsSection>

      <SettingsSection title={m.integrations_section_change_feed()}>
        <ChangeFeed apiUrl={status.openApiUrl.replace(/\/openapi\.json$/, "")} canManage={status.canManage} />
      </SettingsSection>

      <SettingsSection
        title={
          status.canManage ? m.integrations_section_activity_all() : m.integrations_section_activity_mine()
        }
        action={
          status.canManage ? (
            <Link
              to="/settings/audit-log"
              className="text-sm text-muted underline-offset-2 hover:text-fg hover:underline"
            >
              {m.integrations_audit_log_link()}
            </Link>
          ) : null
        }
      >
        <RecentActivity />
      </SettingsSection>
    </SettingsPage>
  );
}
