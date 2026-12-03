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

export const Route = createFileRoute("/forgot-password")({
  head: () => ({ meta: [{ title: "Reset your password · Octavo" }] }),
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
      setError("Too many requests. Wait a few minutes.");
      return;
    }
    // Same answer whether or not the address has an account.
    setSentTo(email);
  }

  return (
    <AuthLayout
      title={sentTo ? "Check your inbox." : "Forgot your password?"}
      subtitle={
        sentTo
          ? `If ${sentTo} has an account, a link is on its way. It works for one hour.`
          : "We email you a link to choose a new one."
      }
      footer={
        <>
          <TextLink to="/login">Back to sign in</TextLink>
        </>
      }
    >
      {sentTo ? (
        <Button variant="secondary" size="lg" className="w-full" onClick={() => setSentTo(null)}>
          Use a different address
        </Button>
      ) : (
        <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
          <Field label="Email">
            <Input name="email" type="email" autoComplete="username" spellCheck={false} required autoFocus />
          </Field>
          <FormError>{error}</FormError>
          <Button type="submit" variant="primary" size="lg" disabled={pending} className="mt-1 w-full">
            {pending ? <Spinner className="text-on-ink" label="Sending" /> : null}
            Send reset link
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
