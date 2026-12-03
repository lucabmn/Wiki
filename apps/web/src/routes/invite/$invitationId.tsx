import { Button, buttonClass } from "@octavo/ui/button";
import { Spinner } from "@octavo/ui/spinner";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { AuthLayout } from "#/features/auth/auth-layout.tsx";
import { getInvitationInfo } from "#/features/auth/auth-server.ts";
import { FormError } from "#/features/auth/form-bits.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { sessionQuery } from "#/lib/session.ts";

export const Route = createFileRoute("/invite/$invitationId")({
  loader: async ({ context, params }) => {
    const [invitation, session] = await Promise.all([
      getInvitationInfo({ data: { id: params.invitationId } }),
      context.queryClient.ensureQueryData(sessionQuery),
    ]);
    return { invitation, session };
  },
  head: () => ({ meta: [{ title: "Invitation · Octavo" }] }),
  component: InvitePage,
});

const ROLE_WORDS: Record<string, string> = {
  owner: "an owner",
  admin: "an admin",
  editor: "an editor",
  viewer: "a viewer",
};

const ENDED: Record<string, string> = {
  expired: "It has expired. Ask for a new one.",
  accepted: "It was already accepted. Sign in to open the workspace.",
  canceled: "It was withdrawn. Ask an admin if you still need access.",
  rejected: "It was declined. Ask an admin for a new one.",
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
      <AuthLayout
        title="No entry for this invitation."
        subtitle="The link is incomplete or the invitation is gone."
      >
        <Link to="/login" className={buttonClass("secondary", "lg", "w-full")}>
          Go to sign in
        </Link>
      </AuthLayout>
    );
  }
  if (invitation.state !== "pending") {
    return (
      <AuthLayout title={`Invitation to ${invitation.workspaceName}.`} subtitle={ENDED[invitation.state]}>
        <Link to="/login" className={buttonClass("secondary", "lg", "w-full")}>
          Go to sign in
        </Link>
      </AuthLayout>
    );
  }

  const intro = `${invitation.inviterName} invited ${invitation.email} to join as ${ROLE_WORDS[invitation.role] ?? "a member"}.`;
  const here = `/invite/${invitationId}`;

  if (!session) {
    return (
      <AuthLayout title={`Join ${invitation.workspaceName}.`} subtitle={intro}>
        <div className="flex flex-col gap-2">
          <Link
            to="/signup"
            search={{ invitation: invitationId }}
            className={buttonClass("primary", "lg", "w-full")}
          >
            Create an account
          </Link>
          <Link to="/login" search={{ redirect: here }} className={buttonClass("secondary", "lg", "w-full")}>
            I already have an account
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
      setError(failure?.message ?? "The invitation could not be accepted. Try again.");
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
      title={`Join ${invitation.workspaceName}.`}
      subtitle={
        sameAddress
          ? intro
          : `This invitation is for ${invitation.email}. You are signed in as ${session.user.email}.`
      }
    >
      <div className="flex flex-col gap-3">
        <FormError>{error}</FormError>
        {sameAddress ? (
          <Button variant="primary" size="lg" className="w-full" disabled={pending !== null} onClick={accept}>
            {pending === "accept" ? <Spinner className="text-on-ink" label="Joining" /> : null}
            Join {invitation.workspaceName}
          </Button>
        ) : null}
        <Button
          variant="secondary"
          size="lg"
          className="w-full"
          disabled={pending !== null}
          onClick={switchAccount}
        >
          {pending === "signout" ? <Spinner label="Signing out" /> : null}
          {sameAddress ? "Use another account" : "Switch account"}
        </Button>
      </div>
    </AuthLayout>
  );
}
