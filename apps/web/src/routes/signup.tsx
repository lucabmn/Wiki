import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { m } from "@octavo/i18n/messages";
import { buttonClass } from "@octavo/ui/button";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { AuthLayout } from "#/features/auth/auth-layout.tsx";
import { getAuthScreenConfig, getInvitationInfo } from "#/features/auth/auth-server.ts";
import { TextLink } from "#/features/auth/form-bits.tsx";
import { SignupForm } from "#/features/auth/signup-form.tsx";
import { pageTitle } from "#/lib/format.ts";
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
  head: () => ({ meta: [{ title: pageTitle(m.auth_signup_meta_title()) }] }),
  component: SignupPage,
});

function SignupPage() {
  const { config, invitation } = Route.useLoaderData();
  if (!invitation && config.signup === "invite-only") {
    return (
      <AuthLayout title={m.auth_signup_invite_only_title()} subtitle={m.auth_signup_invite_only_subtitle()}>
        <Link to="/login" className={buttonClass("secondary", "lg", "w-full")}>
          {m.auth_back_to_sign_in()}
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={
        invitation
          ? m.auth_join_title({ workspace: invitation.workspaceName })
          : config.signup === "first-user"
            ? m.auth_signup_first_user_title()
            : m.auth_signup_title()
      }
      subtitle={
        invitation
          ? m.auth_signup_invited_subtitle({ inviter: invitation.inviterName, email: invitation.email })
          : config.signup === "first-user"
            ? m.auth_signup_first_user_subtitle()
            : undefined
      }
      footer={
        <ParaglideMessage
          message={m.auth_signup_footer_login}
          markup={{ link: ({ children }) => <TextLink to="/login">{children}</TextLink> }}
        />
      }
    >
      <SignupForm
        entraEnabled={config.entraEnabled}
        invitation={invitation ? { id: invitation.id, email: invitation.email } : undefined}
        verificationRequired={config.emailVerificationRequired}
      />
    </AuthLayout>
  );
}
