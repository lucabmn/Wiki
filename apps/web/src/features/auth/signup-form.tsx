import { Button } from "@octavo/ui/button";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { Spinner } from "@octavo/ui/spinner";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { authClient } from "#/lib/auth-client.ts";
import { formText } from "#/lib/form.ts";
import { Divider, FormError, PasswordInput } from "./form-bits.tsx";
import { MicrosoftButton } from "./microsoft-button.tsx";

export const MIN_PASSWORD = 10;

type Errors = Partial<Record<"name" | "email" | "password" | "form", string>>;

function validate(form: FormData): Errors {
  const errors: Errors = {};
  if (!formText(form, "name").trim()) errors.name = "Enter your name.";
  const email = formText(form, "email").trim();
  if (!email) errors.email = "Enter your work email.";
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "Enter a valid email address.";
  if (formText(form, "password").length < MIN_PASSWORD)
    errors.password = `Use at least ${MIN_PASSWORD} characters.`;
  return errors;
}

export function SignupForm({
  entraEnabled,
  invitation,
  verificationRequired,
}: {
  entraEnabled: boolean;
  invitation?: { id: string; email: string } | undefined;
  verificationRequired: boolean;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const found = validate(form);
    setErrors(found);
    if (Object.keys(found).length) return;
    setPending(true);
    const email = formText(form, "email").trim();
    const { error } = await authClient.signUp.email({
      name: formText(form, "name").trim(),
      email,
      password: formText(form, "password"),
    });
    if (error) {
      setPending(false);
      setErrors({
        form:
          error.status === 429
            ? "Too many attempts. Wait a few minutes, then try again."
            : error.code === "PASSWORD_COMPROMISED"
              ? "This password is in a known data breach. Choose another."
              : error.status === 403
                ? "Sign-up is by invitation. Ask an admin to invite this address."
                : // Never confirm that an address already has an account.
                  "Account not created. If you have one, sign in or reset your password.",
      });
      return;
    }
    if (verificationRequired) {
      setPending(false);
      setSentTo(email);
      return;
    }
    queryClient.removeQueries({ queryKey: ["session"] });
    if (invitation) {
      const accepted = await authClient.organization.acceptInvitation({ invitationId: invitation.id });
      if (accepted.data)
        await authClient.organization.setActive({ organizationId: accepted.data.member.organizationId });
      await navigate({ to: "/home" });
      return;
    }
    await navigate({ to: "/onboarding" });
  }

  if (sentTo) {
    return (
      <div className="flex flex-col gap-3 text-sm text-muted">
        <p>
          We sent a link to <span className="font-medium text-fg">{sentTo}</span>. Open it to finish.
        </p>
        <p>Nothing after a few minutes? Check spam.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <Field label="Your name" error={errors.name}>
          <Input name="name" autoComplete="name" enterKeyHint="next" required autoFocus />
        </Field>
        <Field label="Work email" error={errors.email}>
          <Input
            name="email"
            type="email"
            autoComplete="email"
            spellCheck={false}
            enterKeyHint="next"
            required
            defaultValue={invitation?.email}
            readOnly={Boolean(invitation)}
          />
        </Field>
        <Field label="Password" description={`At least ${MIN_PASSWORD} characters.`} error={errors.password}>
          <PasswordInput
            name="password"
            autoComplete="new-password"
            enterKeyHint="done"
            required
            minLength={MIN_PASSWORD}
          />
        </Field>
        <FormError>{errors.form}</FormError>
        <Button type="submit" variant="primary" size="lg" disabled={pending} className="mt-1 w-full">
          {pending ? <Spinner className="text-on-ink" label="Creating account" /> : null}
          {invitation ? "Create account and join" : "Create account"}
        </Button>
      </form>
      {entraEnabled && !invitation ? (
        <>
          <Divider>or</Divider>
          <MicrosoftButton callbackURL="/onboarding" />
        </>
      ) : null}
    </div>
  );
}
