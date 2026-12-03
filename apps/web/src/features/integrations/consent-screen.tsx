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
      <AuthLayout title="This link has expired." subtitle="Start again from the app you were connecting." />
    );
  }
  if (!details.data) {
    return (
      <AuthLayout title="One moment.">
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
    if (failure) setError("Could not switch the workspace. Try again.");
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
      setError("This request has expired. Go back to the app and connect again.");
      return;
    }
    window.location.assign(data.url);
  }

  return (
    <AuthLayout
      title={`Allow ${client.name} to use your wiki?`}
      subtitle={
        <>
          It acts as {session.user.name} ({session.user.email})
          {client.redirectHost ? (
            <>
              {" "}
              and returns to <span className="font-medium text-fg">{client.redirectHost}</span>
            </>
          ) : null}
          .
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-fg" id="consent-workspace">
          Workspace
        </span>
        {workspaces.length > 1 ? (
          <Select
            aria-label="Workspace"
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

      <h2 className="mt-6 text-sm font-medium text-fg">It will be able to</h2>
      <ul className="mt-1 divide-y divide-line border-y border-line">
        <Permission icon={<MagnifyingGlass size={18} />} title="Search and read pages you can see" />
        {wantsWrite ? (
          <Permission icon={<PencilSimple size={18} />} title="Create and edit pages as you">
            {canWrite ? (
              <label className="mt-1.5 flex items-center gap-2 text-sm text-fg">
                <Checkbox checked={allowWrite} onCheckedChange={(v) => setAllowWrite(v === true)} />
                Allow this
              </label>
            ) : (
              "You can only read in this workspace."
            )}
            {canWrite && workspace && !workspace.aiWriteEnabled ? (
              <span className="mt-1 block">AI writing is off here. An admin can turn it on.</span>
            ) : null}
          </Permission>
        ) : null}
        {wantsNotes ? (
          <Permission
            icon={<LockKey size={18} weight="bold" className="text-[var(--space-plum)]" />}
            title="Read and add to your private notes and AI memory"
          >
            <label className="mt-1.5 flex items-center gap-2 text-sm text-fg">
              <Checkbox checked={allowNotes} onCheckedChange={(v) => setAllowNotes(v === true)} />
              Allow this
            </label>
            {workspace && !workspace.aiMemoryEnabled ? (
              <span className="mt-1 block">AI memory is off, so it can only read.</span>
            ) : null}
          </Permission>
        ) : null}
        {requested.some((s) => s === "profile" || s === "email") ? (
          <Permission icon={<IdentificationCard size={18} />} title="See your name and email address" />
        ) : null}
        {requested.includes("offline_access") ? (
          <Permission icon={<ArrowsClockwise size={18} />} title="Stay connected until you disconnect it" />
        ) : null}
      </ul>

      {workspace && !workspace.aiAccessEnabled ? (
        <Notice>
          AI access is off in {workspace.name}. {client.name} cannot read anything until an admin turns it on.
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
          Allow
        </Button>
        <Button variant="secondary" size="lg" onClick={() => void decide(false)} disabled={pending !== null}>
          Deny
        </Button>
      </div>
      <p className="mt-4 text-xs text-subtle">Disconnect any time in Settings › Integrations.</p>
    </AuthLayout>
  );
}
