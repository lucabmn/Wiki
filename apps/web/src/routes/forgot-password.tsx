import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { Spinner } from "@octavo/ui/spinner";
import { createFileRoute } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { AuthLayout } from "#/features/auth/auth-layout.tsx";
import { FormError, TextLink } from "#/features/auth/form-bits.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { formText } from "#/lib/form.ts";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/forgot-password")({
  head: () => ({ meta: [{ title: pageTitle(m.auth_forgot_meta_title()) }] }),
  component: ForgotPasswordPage,
});

function ForgotPasswordPage() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = formText(new FormData(event.currentTarget), "email").trim();
    setPending(true);
    setError(null);
    const { error: failure } = await authClient.requestPasswordReset({
      email,
      redirectTo: "/reset-password",
    });
    setPending(false);
    if (failure?.status === 429) {
      setError(m.auth_forgot_error_rate_limited());
      return;
    }
    // Same answer whether or not the address has an account.
    setSentTo(email);
  }

  return (
    <AuthLayout
      title={sentTo ? m.auth_check_inbox_title() : m.auth_forgot_title()}
      subtitle={sentTo ? m.auth_forgot_sent_subtitle({ email: sentTo }) : m.auth_forgot_subtitle()}
      footer={
        <>
          <TextLink to="/login">{m.auth_back_to_sign_in()}</TextLink>
        </>
      }
    >
      {sentTo ? (
        <Button variant="secondary" size="lg" className="w-full" onClick={() => setSentTo(null)}>
          {m.auth_forgot_other_address()}
        </Button>
      ) : (
        <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
          <Field label={m.auth_field_email()}>
            <Input name="email" type="email" autoComplete="username" spellCheck={false} required autoFocus />
          </Field>
          <FormError>{error}</FormError>
          <Button type="submit" variant="primary" size="lg" disabled={pending} className="mt-1 w-full">
            {pending ? <Spinner className="text-on-ink" label={m.auth_forgot_sending()} /> : null}
            {m.auth_forgot_submit()}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
