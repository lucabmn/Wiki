import { buttonClass } from "@octavo/ui/button";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { AuthLayout } from "#/features/auth/auth-layout.tsx";
import { getAuthScreenConfig, getInvitationInfo } from "#/features/auth/auth-server.ts";
import { TextLink } from "#/features/auth/form-bits.tsx";
import { SignupForm } from "#/features/auth/signup-form.tsx";
import { sessionQuery } from "#/lib/session.ts";

export const Route = createFileRoute("/signup")({
  validateSearch: z.object({ invitation: z.string().max(64).optional() }),
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (session) throw redirect({ to: "/home" });
  },
  loaderDeps: ({ search }) => ({ invitation: search.invitation }),
  loader: async ({ deps }) => {
    const [config, invitation] = await Promise.all([
      getAuthScreenConfig(),
      deps.invitation ? getInvitationInfo({ data: { id: deps.invitation } }) : null,
    ]);
    return {
      config,
      invitation: invitation?.state === "pending" ? { id: deps.invitation ?? "", ...invitation } : null,
    };
  },
  head: () => ({ meta: [{ title: "Create an account · Octavo" }] }),
  component: SignupPage,
});

function SignupPage() {
  const { config, invitation } = Route.useLoaderData();
  const signIn = <TextLink to="/login">Sign in</TextLink>;

  if (!invitation && config.signup === "invite-only") {
    return (
      <AuthLayout
        title="Sign-up is by invitation."
        subtitle="Ask a workspace admin to invite your work email."
      >
        <Link to="/login" className={buttonClass("secondary", "lg", "w-full")}>
          Back to sign in
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={
        invitation
          ? `Join ${invitation.workspaceName}.`
          : config.signup === "first-user"
            ? "Start your wiki."
            : "Create your account."
      }
      subtitle={
        invitation
          ? `${invitation.inviterName} invited ${invitation.email}. Create your account to accept.`
          : config.signup === "first-user"
            ? "You will own this workspace."
            : undefined
      }
      footer={<>Already have an account? {signIn}</>}
    >
      <SignupForm
        entraEnabled={config.entraEnabled}
        invitation={invitation ? { id: invitation.id, email: invitation.email } : undefined}
        verificationRequired={config.emailVerificationRequired}
      />
    </AuthLayout>
  );
}
