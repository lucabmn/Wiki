import { m } from "@octavo/i18n/messages";
import { Button, buttonClass } from "@octavo/ui/button";
import { Field } from "@octavo/ui/field";
import { Spinner } from "@octavo/ui/spinner";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { z } from "zod";
import { authErrorMessage } from "#/features/auth/auth-call.ts";
import { AuthLayout } from "#/features/auth/auth-layout.tsx";
import { FormError, PasswordInput, TextLink } from "#/features/auth/form-bits.tsx";
import { MIN_PASSWORD } from "#/features/auth/signup-form.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { formText } from "#/lib/form.ts";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/reset-password")({
  validateSearch: z.object({ token: z.string().max(200).optional(), error: z.string().max(64).optional() }),
  head: () => ({ meta: [{ title: pageTitle(m.auth_reset_meta_title()) }] }),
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
      setError(m.common_password_too_short({ min: MIN_PASSWORD }));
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
        ? m.auth_password_breached()
        : failure.status === 429
          ? m.auth_error_rate_limited_minutes()
          : authErrorMessage(failure, m.auth_reset_error_failed()),
    );
  }

  if (state === "expired") {
    return (
      <AuthLayout title={m.auth_reset_expired_title()} subtitle={m.auth_reset_expired_subtitle()}>
        <Link to="/forgot-password" className={buttonClass("primary", "lg", "w-full")}>
          {m.auth_reset_send_new()}
        </Link>
      </AuthLayout>
    );
  }
  if (state === "done") {
    return (
      <AuthLayout title={m.auth_reset_done_title()} subtitle={m.auth_reset_done_subtitle()}>
        <Link to="/login" className={buttonClass("primary", "lg", "w-full")}>
          {m.auth_sign_in()}
        </Link>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout
      title={m.auth_reset_title()}
      subtitle={m.auth_reset_subtitle()}
      footer={<TextLink to="/login">{m.auth_back_to_sign_in()}</TextLink>}
    >
      <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {/* Lets password managers attach the new password to the right account. */}
        <input type="text" name="username" autoComplete="username" hidden readOnly />
        <Field
          label={m.auth_reset_password_label()}
          description={m.auth_password_min_hint({ min: MIN_PASSWORD })}
        >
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
          {pending ? <Spinner className="text-on-ink" label={m.common_saving()} /> : null}
          {m.auth_reset_submit()}
        </Button>
      </form>
    </AuthLayout>
  );
}
