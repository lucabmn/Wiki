import { isWorkspaceRole, type WorkspaceRole } from "@octavo/auth/permissions";
import { Avatar } from "@octavo/ui/avatar";
import { Badge } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { Select } from "@octavo/ui/select";
import { Spinner } from "@octavo/ui/spinner";
import { toast } from "@octavo/ui/toast";
import { EnvelopeSimple, UserPlus } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { authCall } from "#/features/auth/auth-call.ts";
import { FormError } from "#/features/auth/form-bits.tsx";
import { CopyButton } from "#/features/integrations/copy.tsx";
import { SettingsPage, SettingsSection } from "#/features/settings/settings-page.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { formText } from "#/lib/form.ts";
import { orpc } from "#/lib/orpc.ts";
import { sessionQuery } from "#/lib/session.ts";
import { assignableRoles, canManageMember, ROLE_DESCRIPTIONS, ROLE_LABELS } from "./roles.ts";

const MEMBERS_KEY = ["members", "list"] as const;
const INVITES_KEY = ["members", "invitations"] as const;

type MemberRow = {
  id: string;
  userId: string;
  role: string;
  createdAt: Date | string;
  user: { name: string; email: string; image?: string | null };
};

type InvitationRow = {
  id: string;
  email: string;
  role: string;
  status: string;
  expiresAt: Date | string;
};

const roleOf = (value: string): WorkspaceRole => (isWorkspaceRole(value) ? value : "viewer");
const inviteLink = (id: string) => `${window.location.origin}/invite/${id}`;
const dateFormat = new Intl.DateTimeFormat("en", { day: "numeric", month: "short" });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function InviteDialog({ actor }: { actor: WorkspaceRole }) {
  const queryClient = useQueryClient();
  const roles = assignableRoles(actor);
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<WorkspaceRole>("editor");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ id: string; email: string } | null>(null);

  const invite = useMutation({
    mutationFn: (email: string) => authCall(authClient.organization.inviteMember({ email, role })),
    onSuccess: (data) => {
      setCreated({ id: data.id, email: data.email });
      void queryClient.invalidateQueries({ queryKey: INVITES_KEY });
    },
    onError: (failure) => setError(failure.message),
  });

  function reset(next: boolean) {
    setOpen(next);
    if (!next) {
      setError(null);
      setCreated(null);
      setRole("editor");
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = formText(new FormData(event.currentTarget), "email").trim().toLowerCase();
    if (!EMAIL.test(email)) return setError("Enter a valid email address.");
    setError(null);
    invite.mutate(email);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={reset}
      trigger={
        <Button variant="mark">
          <UserPlus size={16} aria-hidden />
          Invite people
        </Button>
      }
      title={created ? "Invitation sent" : "Invite people"}
      description={created ? `We emailed ${created.email}. The link works once, for 7 days.` : undefined}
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
            <Button variant="primary" type="submit" form="invite-member" disabled={invite.isPending}>
              {invite.isPending ? <Spinner className="text-on-ink" label="Sending" /> : null}
              Invite
            </Button>
          </>
        )
      }
    >
      {created ? (
        <div className="flex min-w-0 items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-md border border-line bg-raised px-3 py-2 font-mono text-xs text-fg">
            {inviteLink(created.id)}
          </code>
          <CopyButton value={inviteLink(created.id)} label="Copy invitation link" />
        </div>
      ) : (
        <form id="invite-member" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <Field label="Email">
            <Input name="email" type="email" autoComplete="off" spellCheck={false} autoFocus required />
          </Field>
          <Field label="Role" description={ROLE_DESCRIPTIONS[role]}>
            <Select<WorkspaceRole>
              aria-label="Role"
              value={role}
              onValueChange={setRole}
              options={roles.map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
            />
          </Field>
          <FormError>{error}</FormError>
        </form>
      )}
    </Dialog>
  );
}

function RemoveMember({ member, onDone }: { member: MemberRow; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const remove = useMutation({
    mutationFn: () => authCall(authClient.organization.removeMember({ memberIdOrEmail: member.id })),
    onSuccess: () => {
      setOpen(false);
      toast.add({ title: `${member.user.name} removed` });
      onDone();
    },
    onError: (failure) => toast.add({ title: "Not removed", description: failure.message, type: "error" }),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button size="sm" variant="ghost" aria-label={`Remove ${member.user.name}`}>
          Remove
        </Button>
      }
      title={`Remove ${member.user.name}?`}
      description="They lose access at once. Their pages and comments stay."
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => remove.mutate()} disabled={remove.isPending}>
            Remove
          </Button>
        </>
      }
    />
  );
}

function MemberRowView({
  member,
  actor,
  isSelf,
  lastOwner,
  onChanged,
}: {
  member: MemberRow;
  actor: WorkspaceRole;
  isSelf: boolean;
  lastOwner: boolean;
  onChanged: () => void;
}) {
  const role = roleOf(member.role);
  const manageable = !isSelf && canManageMember(actor, role);
  const change = useMutation({
    mutationFn: (next: WorkspaceRole) =>
      authCall(authClient.organization.updateMemberRole({ memberId: member.id, role: next })),
    onSuccess: (_data, next) => {
      toast.add({ title: `${member.user.name} is now ${ROLE_LABELS[next].toLowerCase()}` });
      onChanged();
    },
    onError: (failure) =>
      toast.add({ title: "Role not changed", description: failure.message, type: "error" }),
  });

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <Avatar name={member.user.name} src={member.user.image ?? null} size={32} />
      <div className="min-w-0 flex-1 basis-48">
        <p className="flex items-center gap-2 truncate text-sm font-medium text-fg">
          {member.user.name}
          {isSelf ? <span className="text-xs font-normal text-muted">(you)</span> : null}
        </p>
        <p className="truncate text-sm text-muted">{member.user.email}</p>
      </div>
      <div className="flex items-center gap-2">
        {manageable && !lastOwner ? (
          <>
            <Select<WorkspaceRole>
              aria-label={`Role of ${member.user.name}`}
              value={role}
              disabled={change.isPending}
              onValueChange={(next) => next !== role && change.mutate(next)}
              options={assignableRoles(actor)
                .concat(assignableRoles(actor).includes(role) ? [] : [role])
                .map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
              className="w-32"
            />
            <RemoveMember member={member} onDone={onChanged} />
          </>
        ) : (
          <span className="flex items-center gap-2">
            <Badge tone={role === "owner" ? "mark" : "neutral"}>{ROLE_LABELS[role]}</Badge>
            {lastOwner ? <span className="text-xs text-muted">Only owner</span> : null}
          </span>
        )}
      </div>
    </li>
  );
}

function InvitationRowView({
  invitation,
  canManage,
  onChanged,
}: {
  invitation: InvitationRow;
  canManage: boolean;
  onChanged: () => void;
}) {
  const role = roleOf(invitation.role);
  const [now] = useState(() => Date.now());
  const expired = new Date(invitation.expiresAt).getTime() < now;
  const resend = useMutation({
    mutationFn: () =>
      authCall(authClient.organization.inviteMember({ email: invitation.email, role, resend: true })),
    onSuccess: () => {
      toast.add({ title: "Invitation resent" });
      onChanged();
    },
    onError: (failure) => toast.add({ title: "Not sent", description: failure.message, type: "error" }),
  });
  const cancel = useMutation({
    mutationFn: () => authCall(authClient.organization.cancelInvitation({ invitationId: invitation.id })),
    onSuccess: () => {
      toast.add({ title: "Invitation cancelled" });
      onChanged();
    },
    onError: (failure) => toast.add({ title: "Not cancelled", description: failure.message, type: "error" }),
  });
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-pill border border-dashed border-line-strong text-muted">
        <EnvelopeSimple size={14} aria-hidden />
      </span>
      <div className="min-w-0 flex-1 basis-48">
        <p className="truncate text-sm font-medium text-fg">{invitation.email}</p>
        <p className="text-sm text-muted">
          {ROLE_LABELS[role]} ·{" "}
          {expired ? "Expired" : `Expires ${dateFormat.format(new Date(invitation.expiresAt))}`}
        </p>
      </div>
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          {expired ? null : (
            <CopyButton
              value={inviteLink(invitation.id)}
              label={`Copy invitation link for ${invitation.email}`}
            />
          )}
          <Button size="sm" onClick={() => resend.mutate()} disabled={resend.isPending}>
            Resend
          </Button>
          <Button size="sm" variant="ghost" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
            Cancel
          </Button>
        </div>
      ) : null}
    </li>
  );
}

export function MembersSettings() {
  const queryClient = useQueryClient();
  const { data: workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions());
  const { data: session } = useQuery(sessionQuery);
  const actor = workspace.role;
  const canManage = actor === "owner" || actor === "admin";

  const members = useQuery({
    queryKey: [...MEMBERS_KEY, workspace.id],
    queryFn: async () => {
      const data = await authCall(authClient.organization.listMembers({ query: { limit: 500 } }));
      return data.members as MemberRow[];
    },
  });
  const invitations = useQuery({
    queryKey: [...INVITES_KEY, workspace.id],
    enabled: canManage,
    queryFn: async () => {
      const data = (await authCall(authClient.organization.listInvitations())) as InvitationRow[];
      return data.filter((i) => i.status === "pending");
    },
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["members"] });
  };

  const rows = [...(members.data ?? [])].sort(
    (a, b) =>
      ["owner", "admin", "editor", "viewer"].indexOf(a.role) -
        ["owner", "admin", "editor", "viewer"].indexOf(b.role) || a.user.name.localeCompare(b.user.name),
  );
  const owners = rows.filter((m) => m.role === "owner").length;

  return (
    <SettingsPage title="Members" actions={canManage ? <InviteDialog actor={actor} /> : null}>
      <SettingsSection
        title={members.data ? `${rows.length} ${rows.length === 1 ? "member" : "members"}` : "Members"}
      >
        {members.isPending ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : members.isError ? (
          <p className="text-sm text-danger">Members could not be loaded.</p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {rows.map((m) => (
              <MemberRowView
                key={m.id}
                member={m}
                actor={actor}
                isSelf={m.userId === session?.user.id}
                lastOwner={m.role === "owner" && owners === 1}
                onChanged={refresh}
              />
            ))}
          </ul>
        )}
      </SettingsSection>
      {canManage && (invitations.isError || invitations.data?.length) ? (
        <SettingsSection title="Pending invitations">
          {invitations.isError ? (
            <p className="text-sm text-danger">Invitations could not be loaded.</p>
          ) : (
            <ul className="divide-y divide-line border-y border-line">
              {invitations.data?.map((i) => (
                <InvitationRowView key={i.id} invitation={i} canManage={canManage} onChanged={refresh} />
              ))}
            </ul>
          )}
        </SettingsSection>
      ) : null}
    </SettingsPage>
  );
}
