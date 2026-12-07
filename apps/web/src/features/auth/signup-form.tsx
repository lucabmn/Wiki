import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { m } from "@octavo/i18n/messages";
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
  if (!formText(form, "name").trim()) errors.name = m.auth_signup_error_name();
  const email = formText(form, "email").trim();
  if (!email) errors.email = m.auth_signup_error_email_missing();
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = m.auth_signup_error_email_invalid();
  if (formText(form, "password").length < MIN_PASSWORD)
    errors.password = m.common_password_too_short({ min: MIN_PASSWORD });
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
            ? m.auth_error_rate_limited_minutes()
            : error.code === "PASSWORD_COMPROMISED"
              ? m.auth_password_breached()
              : error.status === 403
                ? m.auth_signup_error_invite_only()
                : // Never confirm that an address already has an account.
                  m.auth_signup_error_not_created(),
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
          <ParaglideMessage
            message={m.auth_signup_sent}
            inputs={{ email: sentTo }}
            markup={{
              strong: ({ children }) => <span className="font-medium text-fg">{children}</span>,
            }}
          />
        </p>
        <p>{m.auth_signup_sent_hint()}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <Field label={m.auth_field_name()} error={errors.name}>
          <Input name="name" autoComplete="name" enterKeyHint="next" required autoFocus />
        </Field>
        <Field label={m.auth_field_work_email()} error={errors.email}>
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
        <Field
          label={m.auth_field_password()}
          description={m.auth_password_min_hint({ min: MIN_PASSWORD })}
          error={errors.password}
        >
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
          {pending ? <Spinner className="text-on-ink" label={m.auth_signup_creating()} /> : null}
          {invitation ? m.auth_signup_submit_join() : m.auth_signup_submit()}
        </Button>
      </form>
      {entraEnabled && !invitation ? (
        <>
          <Divider>{m.common_or()}</Divider>
          <MicrosoftButton callbackURL="/onboarding" />
        </>
      ) : null}
    </div>
  );
}
