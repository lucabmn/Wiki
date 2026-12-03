import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { AuthLayout } from "#/features/auth/auth-layout.tsx";
import { getAuthScreenConfig } from "#/features/auth/auth-server.ts";
import { safeRedirect, TextLink } from "#/features/auth/form-bits.tsx";
import { LoginForm } from "#/features/auth/login-form.tsx";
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
  head: () => ({ meta: [{ title: "Sign in · Octavo" }] }),
  component: LoginPage,
});

function LoginPage() {
  const config = Route.useLoaderData();
  const search = Route.useSearch();
  const connecting = "client_id" in search;
  return (
    <AuthLayout
      title="Welcome back."
      subtitle={connecting ? "Sign in to connect the app. You choose what it may do next." : undefined}
      footer={
        config.signup !== "invite-only" ? (
          <>
            New here? <TextLink to="/signup">Create an account</TextLink>
          </>
        ) : (
          "No account? Ask an admin for an invitation."
        )
      }
    >
      <LoginForm config={config} redirectTo={safeRedirect(search.redirect)} callbackError={search.error} />
    </AuthLayout>
  );
}
