import { Badge } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { Switch } from "@octavo/ui/switch";
import { toast } from "@octavo/ui/toast";
import { Plugs, WarningCircle } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useState } from "react";
import { errorMessage } from "#/components/shell/network-status.tsx";
import { SettingsPage, SettingsSection } from "#/features/settings/settings-page.tsx";
import { timeAgo } from "#/lib/format.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { MEMORY_NAME } from "#/features/notes/marks.tsx";
import { ConnectGuides } from "./connect-guides.tsx";
import { NotesScopeBadge } from "./scope-badges.tsx";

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
      toast.add({ title: `${connection.clientName} disconnected` });
      void queryClient.invalidateQueries({ queryKey: orpc.integration.key() });
    },
    onError: (error) =>
      toast.add({ title: "Not disconnected", description: errorMessage(error), type: "error" }),
  });
  const whose = connection.mine ? "your account" : `${connection.userName}'s account`;
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button size="sm" aria-label={`Disconnect ${connection.clientName} from ${whose}`}>
          Disconnect
        </Button>
      }
      title={`Disconnect ${connection.clientName}?`}
      description={`It stops working for ${whose} right away.`}
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button variant="danger" disabled={revoke.isPending} onClick={() => revoke.mutate()}>
            Disconnect
          </Button>
        </>
      }
    />
  );
}

function Connections({ showOwner }: { showOwner: boolean }) {
  const { data: connections } = useQuery(orpc.integration.connections.queryOptions());
  if (!connections) return <p className="text-sm text-muted">Loading…</p>;
  if (connections.length === 0) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted">
        <Plugs size={16} aria-hidden />
        Nothing connected yet
      </p>
    );
  }
  return (
    <ul className="divide-y divide-line border-y border-line">
      {connections.map((c) => (
        <li key={`${c.clientId}:${c.userId}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
          <div className="min-w-0 flex-1 basis-60">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
              {c.clientName}
              <Badge tone={c.scopes.includes("wiki:write") ? "mark" : "neutral"}>
                {c.scopes.includes("wiki:write") ? "Read and write" : "Read only"}
              </Badge>
              {c.scopes.includes("notes") ? <NotesScopeBadge /> : null}
            </p>
            <p className="mt-0.5 text-sm text-muted">
              {showOwner ? `${c.mine ? "You" : c.userName} · ` : ""}
              {c.redirectHost ? `${c.redirectHost} · ` : ""}
              {c.lastUsedAt
                ? `Last used ${timeAgo(c.lastUsedAt)}`
                : `Connected ${timeAgo(c.connectedAt)}, not used yet`}
            </p>
          </div>
          <DisconnectButton connection={c} />
        </li>
      ))}
    </ul>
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

function AiSwitches({ status }: { status: Status }) {
  const queryClient = useQueryClient();
  const key = orpc.integration.status.queryKey();
  const update = useMutation({
    mutationFn: (patch: { aiAccessEnabled?: boolean; aiWriteEnabled?: boolean; aiMemoryEnabled?: boolean }) =>
      client.workspace.update(patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Status>(key);
      queryClient.setQueryData<Status>(key, (s) => (s ? { ...s, ...patch } : s));
      return { previous };
    },
    onError: (error, _patch, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(key, ctx.previous);
      toast.add({ title: "Setting not saved", description: errorMessage(error), type: "error" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: orpc.workspace.key() }),
  });
  const manage = status.canManage;
  return (
    <div className="divide-y divide-line border-y border-line">
      <Setting
        title="AI access"
        description="Search and read, only what the connecting person can see."
        checked={status.aiAccessEnabled}
        disabled={!manage}
        onChange={(aiAccessEnabled) => update.mutate({ aiAccessEnabled })}
      />
      <Setting
        title="Allow AI to write"
        description="Create and edit pages, only where that person can edit."
        checked={status.aiAccessEnabled && status.aiWriteEnabled}
        disabled={!manage || !status.aiAccessEnabled}
        onChange={(aiWriteEnabled) => update.mutate({ aiWriteEnabled })}
      />
      <Setting
        title={MEMORY_NAME}
        description="Let AI keep memory in each person's private notes."
        checked={status.aiAccessEnabled && status.aiMemoryEnabled}
        disabled={!manage || !status.aiAccessEnabled}
        onChange={(aiMemoryEnabled) => update.mutate({ aiMemoryEnabled })}
      />
      {manage ? null : <p className="py-3 text-sm text-muted">Only owners and admins can change these.</p>}
    </div>
  );
}

// [done, refused]
const VERBS: Record<string, [string, string]> = {
  "ai.search": ["searched", "tried to search"],
  "ai.fetch": ["read", "tried to read"],
  "ai.list_spaces": ["listed spaces", "tried to list spaces"],
  "ai.list_pages": ["listed pages in", "tried to list pages in"],
  "ai.page_create": ["created", "tried to create a page"],
  "ai.page_update": ["edited", "tried to edit"],
};

function describe(row: Activity): ReactNode {
  const refused = row.metadata.outcome !== undefined && row.metadata.outcome !== "ok";
  const verb = VERBS[row.action]?.[refused ? 1 : 0] ?? row.action.replace(/^ai\./, "").replace(/_/g, " ");
  const query = row.action === "ai.search" ? row.metadata.query : null;
  const target =
    typeof query === "string"
      ? `for “${query}”`
      : row.targetLabel
        ? row.targetLabel
        : row.targetId
          ? "a page"
          : null;
  const pageLink =
    row.targetType === "page" && row.targetId && row.metadata.outcome === "ok" ? (
      <Link
        to="/pages/$pageId"
        params={{ pageId: row.targetId }}
        className="text-fg underline-offset-2 hover:underline"
      >
        {target}
      </Link>
    ) : (
      target
    );
  return (
    <>
      <span className="font-medium text-fg">{row.actorLabel}</span> {verb}
      {pageLink ? <> {pageLink}</> : null}
    </>
  );
}

function RecentActivity() {
  const { data: rows } = useQuery(orpc.integration.activity.queryOptions({ input: { limit: 20 } }));
  if (!rows) return <p className="text-sm text-muted">Loading…</p>;
  if (rows.length === 0) return <p className="text-sm text-muted">No AI activity yet.</p>;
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
                  Refused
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
    <SettingsPage title="Integrations">
      <SettingsSection title="Connect an AI client">
        {status.aiAccessEnabled ? null : (
          <p className="mb-5 flex items-center gap-2 rounded-md border border-line bg-raised px-3 py-2.5 text-sm text-muted">
            <WarningCircle size={16} className="shrink-0 text-fg" aria-hidden />
            AI access is off. {status.canManage ? "Turn it on below." : "Ask an admin to turn it on."}
          </p>
        )}
        <ConnectGuides mcpUrl={status.mcpUrl} openApiUrl={status.openApiUrl} oauth={status.oauthAvailable} />
      </SettingsSection>

      <SettingsSection title={status.canManage ? "Connected clients" : "Your connected clients"}>
        <Connections showOwner={status.canManage} />
      </SettingsSection>

      <SettingsSection title="Permissions">
        <AiSwitches status={status} />
      </SettingsSection>

      <SettingsSection
        title={status.canManage ? "Recent AI activity" : "Your recent AI activity"}
        action={
          status.canManage ? (
            <Link
              to="/settings/audit-log"
              className="text-sm text-muted underline-offset-2 hover:text-fg hover:underline"
            >
              Audit log
            </Link>
          ) : null
        }
      >
        <RecentActivity />
      </SettingsSection>
    </SettingsPage>
  );
}
