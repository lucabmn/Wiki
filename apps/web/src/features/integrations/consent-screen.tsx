import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Checkbox } from "@octavo/ui/checkbox";
import { Select } from "@octavo/ui/select";
import { Spinner } from "@octavo/ui/spinner";
import {
  ArrowsClockwise,
  IdentificationCard,
  LockKey,
  MagnifyingGlass,
  PencilSimple,
  WarningCircle,
} from "@phosphor-icons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { AuthLayout } from "#/features/auth/auth-layout.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { orpc } from "#/lib/orpc.ts";
import { grantedScope } from "./consent-scopes.ts";
import type { SessionInfo } from "#/lib/session.ts";

type Decision = { redirect?: boolean; url?: string };

function Permission({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <li className="flex gap-3 py-3">
      <span className="mt-0.5 text-muted" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-fg">{title}</p>
        {children ? <div className="mt-0.5 text-sm text-muted">{children}</div> : null}
      </div>
    </li>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="mt-4 flex gap-2 rounded-md border border-line bg-raised px-3 py-2.5 text-sm text-muted">
      <WarningCircle size={16} className="mt-0.5 shrink-0 text-fg" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

export function ConsentScreen({
  query,
  session,
}: {
  query: URLSearchParams;
  session: NonNullable<SessionInfo>;
}) {
  const queryClient = useQueryClient();
  const clientId = query.get("client_id") ?? "";
  const requested = (query.get("scope") ?? "").split(" ").filter(Boolean);
  const wantsWrite = requested.includes("wiki:write");
  const wantsNotes = requested.includes("notes");
  const details = useQuery({
    ...orpc.integration.consentRequest.queryOptions({
      input: { clientId, redirectUri: query.get("redirect_uri") ?? undefined },
    }),
    enabled: Boolean(clientId),
    retry: false,
  });
  const [allowWrite, setAllowWrite] = useState(true);
  const [allowNotes, setAllowNotes] = useState(true);
  const [pending, setPending] = useState<"allow" | "deny" | "workspace" | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!clientId || details.isError) {
    return (
      <AuthLayout
        title={m.integrations_consent_expired_title()}
        subtitle={m.integrations_consent_expired_subtitle()}
      />
    );
  }
  if (!details.data) {
    return (
      <AuthLayout title={m.integrations_consent_loading_title()}>
        <Spinner />
      </AuthLayout>
    );
  }

  const { client, workspaces, activeWorkspaceId } = details.data;
  const workspace = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];
  const canWrite = workspace ? workspace.role !== "viewer" : false;
  const grantsWrite = wantsWrite && canWrite && allowWrite;

  async function switchWorkspace(organizationId: string) {
    setPending("workspace");
    const { error: failure } = await authClient.organization.setActive({ organizationId });
    if (failure) setError(m.integrations_consent_error_workspace());
    await queryClient.invalidateQueries();
    setPending(null);
  }

  async function decide(accept: boolean) {
    setPending(accept ? "allow" : "deny");
    setError(null);
    // Declined scopes are left out of the grant, so the token never carries them.
    const scope = accept ? grantedScope(requested, { write: grantsWrite, notes: allowNotes }) : undefined;
    const { data, error: failure } = await authClient.$fetch<Decision>("/oauth2/consent", {
      method: "POST",
      body: { accept, ...(scope ? { scope } : {}) },
    });
    if (failure || !data?.url) {
      setPending(null);
      setError(m.integrations_consent_error_expired());
      return;
    }
    window.location.assign(data.url);
  }

  const actor = { name: session.user.name, email: session.user.email };

  return (
    <AuthLayout
      title={m.integrations_consent_title({ client: client.name })}
      subtitle={
        client.redirectHost ? (
          <ParaglideMessage
            message={m.integrations_consent_acts_as_returns}
            inputs={{ ...actor, host: client.redirectHost }}
            markup={{ host: ({ children }) => <span className="font-medium text-fg">{children}</span> }}
          />
        ) : (
          m.integrations_consent_acts_as(actor)
        )
      }
    >
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-fg" id="consent-workspace">
          {m.integrations_consent_workspace()}
        </span>
        {workspaces.length > 1 ? (
          <Select
            aria-label={m.integrations_consent_workspace()}
            value={workspace?.id ?? ""}
            onValueChange={(id) => void switchWorkspace(id)}
            disabled={pending !== null}
            options={workspaces.map((w) => ({ value: w.id, label: w.name }))}
          />
        ) : (
          <p className="text-sm text-fg" aria-labelledby="consent-workspace">
            {workspace?.name}
          </p>
        )}
      </div>

      <h2 className="mt-6 text-sm font-medium text-fg">{m.integrations_consent_permissions_heading()}</h2>
      <ul className="mt-1 divide-y divide-line border-y border-line">
        <Permission icon={<MagnifyingGlass size={18} />} title={m.integrations_consent_permission_read()} />
        {wantsWrite ? (
          <Permission icon={<PencilSimple size={18} />} title={m.integrations_consent_permission_write()}>
            {canWrite ? (
              <label className="mt-1.5 flex items-center gap-2 text-sm text-fg">
                <Checkbox checked={allowWrite} onCheckedChange={(v) => setAllowWrite(v === true)} />
                {m.integrations_consent_allow_this()}
              </label>
            ) : (
              m.integrations_consent_read_only_role()
            )}
            {canWrite && workspace && !workspace.aiWriteEnabled ? (
              <span className="mt-1 block">{m.integrations_consent_write_off()}</span>
            ) : null}
          </Permission>
        ) : null}
        {wantsNotes ? (
          <Permission
            icon={<LockKey size={18} weight="bold" className="text-[var(--space-plum)]" />}
            title={m.integrations_consent_permission_notes()}
          >
            <label className="mt-1.5 flex items-center gap-2 text-sm text-fg">
              <Checkbox checked={allowNotes} onCheckedChange={(v) => setAllowNotes(v === true)} />
              {m.integrations_consent_allow_this()}
            </label>
            {workspace && !workspace.aiMemoryEnabled ? (
              <span className="mt-1 block">{m.integrations_consent_memory_off()}</span>
            ) : null}
          </Permission>
        ) : null}
        {requested.some((s) => s === "profile" || s === "email") ? (
          <Permission
            icon={<IdentificationCard size={18} />}
            title={m.integrations_consent_permission_profile()}
          />
        ) : null}
        {requested.includes("offline_access") ? (
          <Permission
            icon={<ArrowsClockwise size={18} />}
            title={m.integrations_consent_permission_offline()}
          />
        ) : null}
      </ul>

      {workspace && !workspace.aiAccessEnabled ? (
        <Notice>
          {m.integrations_consent_access_off({ workspace: workspace.name, client: client.name })}
        </Notice>
      ) : null}

      {error ? (
        <p role="alert" className="mt-4 text-sm text-danger">
          {error}
        </p>
      ) : null}

      <div className="mt-6 flex flex-wrap gap-2">
        <Button variant="mark" size="lg" onClick={() => void decide(true)} disabled={pending !== null}>
          {pending === "allow" ? <Spinner /> : null}
          {m.integrations_consent_allow()}
        </Button>
        <Button variant="secondary" size="lg" onClick={() => void decide(false)} disabled={pending !== null}>
          {m.integrations_consent_deny()}
        </Button>
      </div>
      <p className="mt-4 text-xs text-subtle">{m.integrations_consent_footer()}</p>
    </AuthLayout>
  );
}
