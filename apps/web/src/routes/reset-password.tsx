import { Button, buttonClass } from "@octavo/ui/button";
import { Field } from "@octavo/ui/field";
import { Spinner } from "@octavo/ui/spinner";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { z } from "zod";
import { AuthLayout } from "#/features/auth/auth-layout.tsx";
import { FormError, PasswordInput, TextLink } from "#/features/auth/form-bits.tsx";
import { MIN_PASSWORD } from "#/features/auth/signup-form.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { formText } from "#/lib/form.ts";

export const Route = createFileRoute("/reset-password")({
  validateSearch: z.object({ token: z.string().max(200).optional(), error: z.string().max(64).optional() }),
  head: () => ({ meta: [{ title: "Choose a new password · Octavo" }] }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const { token, error: linkError } = Route.useSearch();
  const [state, setState] = useState<"form" | "done" | "expired">(token && !linkError ? "form" : "expired");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const newPassword = formText(new FormData(event.currentTarget), "password");
    if (newPassword.length < MIN_PASSWORD) {
      setError(`Use at least ${MIN_PASSWORD} characters.`);
      return;
    }
    setPending(true);
    setError(null);
    const { error: failure } = await authClient.resetPassword({ newPassword, token: token ?? "" });
    setPending(false);
    if (!failure) return setState("done");
    if (failure.code === "INVALID_TOKEN" || (failure.status === 400 && /token/i.test(failure.message ?? "")))
      return setState("expired");
    setError(
      failure.code === "PASSWORD_COMPROMISED"
        ? "This password is in a known data breach. Choose another."
        : failure.status === 429
          ? "Too many attempts. Wait a few minutes, then try again."
          : (failure.message ?? "The password could not be changed. Try again."),
    );
  }

  if (state === "expired") {
    return (
      <AuthLayout title="This link has expired." subtitle="Reset links work once, for one hour.">
        <Link to="/forgot-password" className={buttonClass("primary", "lg", "w-full")}>
          Send a new link
        </Link>
      </AuthLayout>
    );
  }
  if (state === "done") {
    return (
      <AuthLayout title="Password changed." subtitle="Sign in with your new password.">
        <Link to="/login" className={buttonClass("primary", "lg", "w-full")}>
          Sign in
        </Link>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout
      title="Choose a new password."
      subtitle="This signs you out on every device."
      footer={<TextLink to="/login">Back to sign in</TextLink>}
    >
      <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {/* Lets password managers attach the new password to the right account. */}
        <input type="text" name="username" autoComplete="username" hidden readOnly />
        <Field label="New password" description={`At least ${MIN_PASSWORD} characters.`}>
          <PasswordInput
            name="password"
            autoComplete="new-password"
            required
            minLength={MIN_PASSWORD}
            autoFocus
          />
        </Field>
        <FormError>{error}</FormError>
        <Button type="submit" variant="primary" size="lg" disabled={pending} className="mt-1 w-full">
          {pending ? <Spinner className="text-on-ink" label="Saving" /> : null}
          Save new password
        </Button>
      </form>
    </AuthLayout>
  );
}
