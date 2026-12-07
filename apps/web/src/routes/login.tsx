import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { m } from "@octavo/i18n/messages";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { AuthLayout } from "#/features/auth/auth-layout.tsx";
import { getAuthScreenConfig } from "#/features/auth/auth-server.ts";
import { safeRedirect, TextLink } from "#/features/auth/form-bits.tsx";
import { LoginForm } from "#/features/auth/login-form.tsx";
import { pageTitle } from "#/lib/format.ts";
import { sessionQuery } from "#/lib/session.ts";

export const Route = createFileRoute("/login")({
  // Loose: an OAuth authorisation from an AI client arrives with signed parameters (client_id, sig, …)
  // that Better Auth's client reads back from the address bar, so they must survive untouched.
  validateSearch: z.looseObject({
    redirect: z.string().max(2000).optional(),
    error: z.string().max(64).optional(),
  }),
  beforeLoad: async ({ context, search }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    // A signed OAuth request may ask a signed-in user to sign in again (prompt=login): show the form.
    if (session && !("sig" in search)) throw redirect({ href: safeRedirect(search.redirect) });
  },
  loader: () => getAuthScreenConfig(),
  head: () => ({ meta: [{ title: pageTitle(m.auth_login_meta_title()) }] }),
  component: LoginPage,
});

function LoginPage() {
  const config = Route.useLoaderData();
  const search = Route.useSearch();
  const connecting = "client_id" in search;
  return (
    <AuthLayout
      title={m.auth_login_title()}
      subtitle={connecting ? m.auth_login_subtitle_connecting() : undefined}
      footer={
        config.signup !== "invite-only" ? (
          <ParaglideMessage
            message={m.auth_login_footer_signup}
            markup={{ link: ({ children }) => <TextLink to="/signup">{children}</TextLink> }}
          />
        ) : (
          m.auth_login_footer_invite_only()
        )
      }
    >
      <LoginForm config={config} redirectTo={safeRedirect(search.redirect)} callbackError={search.error} />
    </AuthLayout>
  );
}
