import { m } from "@octavo/i18n/messages";
import { Button, buttonClass } from "@octavo/ui/button";
import { Spinner } from "@octavo/ui/spinner";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { authErrorMessage } from "#/features/auth/auth-call.ts";
import { AuthLayout } from "#/features/auth/auth-layout.tsx";
import { getInvitationInfo } from "#/features/auth/auth-server.ts";
import { FormError } from "#/features/auth/form-bits.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { pageTitle } from "#/lib/format.ts";
import { sessionQuery } from "#/lib/session.ts";

export const Route = createFileRoute("/invite/$invitationId")({
  loader: async ({ context, params }) => {
    const [invitation, session] = await Promise.all([
      getInvitationInfo({ data: { id: params.invitationId } }),
      context.queryClient.ensureQueryData(sessionQuery),
    ]);
    return { invitation, session };
  },
  head: () => ({ meta: [{ title: pageTitle(m.auth_invite_meta_title()) }] }),
  component: InvitePage,
});

const ENDED: Record<string, () => string> = {
  expired: m.auth_invite_ended_expired,
  accepted: m.auth_invite_ended_accepted,
  canceled: m.auth_invite_ended_canceled,
  rejected: m.auth_invite_ended_rejected,
};

function InvitePage() {
  const { invitationId } = Route.useParams();
  const { invitation, session } = Route.useLoaderData();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<"accept" | "signout" | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (invitation.state === "missing") {
    return (
      <AuthLayout title={m.auth_invite_missing_title()} subtitle={m.auth_invite_missing_subtitle()}>
        <Link to="/login" className={buttonClass("secondary", "lg", "w-full")}>
          {m.auth_invite_go_to_sign_in()}
        </Link>
      </AuthLayout>
    );
  }
  if (invitation.state !== "pending") {
    return (
      <AuthLayout
        title={m.auth_invite_ended_title({ workspace: invitation.workspaceName })}
        subtitle={ENDED[invitation.state]?.()}
      >
        <Link to="/login" className={buttonClass("secondary", "lg", "w-full")}>
          {m.auth_invite_go_to_sign_in()}
        </Link>
      </AuthLayout>
    );
  }

  // The role picks the sentence (a variant message): "as an owner" does not translate word by word.
  const intro = m.auth_invite_intro({
    inviter: invitation.inviterName,
    email: invitation.email,
    role: invitation.role,
  });
  const title = m.auth_join_title({ workspace: invitation.workspaceName });
  const here = `/invite/${invitationId}`;

  if (!session) {
    return (
      <AuthLayout title={title} subtitle={intro}>
        <div className="flex flex-col gap-2">
          <Link
            to="/signup"
            search={{ invitation: invitationId }}
            className={buttonClass("primary", "lg", "w-full")}
          >
            {m.auth_invite_create_account()}
          </Link>
          <Link to="/login" search={{ redirect: here }} className={buttonClass("secondary", "lg", "w-full")}>
            {m.auth_invite_have_account()}
          </Link>
        </div>
      </AuthLayout>
    );
  }

  const sameAddress = session.user.email.toLowerCase() === invitation.email.toLowerCase();

  async function accept() {
    setPending("accept");
    setError(null);
    const { data, error: failure } = await authClient.organization.acceptInvitation({ invitationId });
    if (failure || !data) {
      setPending(null);
      setError(authErrorMessage(failure, m.auth_invite_error_accept()));
      return;
    }
    await authClient.organization.setActive({ organizationId: data.member.organizationId });
    queryClient.clear();
    await navigate({ to: "/home" });
  }

  async function switchAccount() {
    setPending("signout");
    await authClient.signOut();
    queryClient.clear();
    await navigate({ to: "/login", search: { redirect: here } });
  }

  return (
    <AuthLayout
      title={title}
      subtitle={
        sameAddress
          ? intro
          : m.auth_invite_wrong_account({ invited: invitation.email, current: session.user.email })
      }
    >
      <div className="flex flex-col gap-3">
        <FormError>{error}</FormError>
        {sameAddress ? (
          <Button variant="primary" size="lg" className="w-full" disabled={pending !== null} onClick={accept}>
            {pending === "accept" ? (
              <Spinner className="text-on-ink" label={m.auth_invite_joining()} />
            ) : null}
            {m.auth_invite_join({ workspace: invitation.workspaceName })}
          </Button>
        ) : null}
        <Button
          variant="secondary"
          size="lg"
          className="w-full"
          disabled={pending !== null}
          onClick={switchAccount}
        >
          {pending === "signout" ? <Spinner label={m.auth_invite_signing_out()} /> : null}
          {sameAddress ? m.auth_invite_other_account() : m.auth_invite_switch_account()}
        </Button>
      </div>
    </AuthLayout>
  );
}
