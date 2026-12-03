import { Button } from "@octavo/ui/button";
import { Checkbox } from "@octavo/ui/checkbox";
import { Field } from "@octavo/ui/field";
import { Spinner } from "@octavo/ui/spinner";
import { toast } from "@octavo/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { authCall } from "#/features/auth/auth-call.ts";
import { FormError, PasswordInput, TextLink } from "#/features/auth/form-bits.tsx";
import { MIN_PASSWORD } from "#/features/auth/signup-form.tsx";
import { SettingsSection } from "#/features/settings/settings-page.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { formText } from "#/lib/form.ts";

type Errors = { current?: string; next?: string; confirm?: string; form?: string };

export function PasswordSection({ hasPassword, email }: { hasPassword: boolean; email: string }) {
  const queryClient = useQueryClient();
  const [errors, setErrors] = useState<Errors>({});
  const [signOutOthers, setSignOutOthers] = useState(true);

  const change = useMutation({
    mutationFn: (input: { currentPassword: string; newPassword: string }) =>
      authCall(authClient.changePassword({ ...input, revokeOtherSessions: signOutOthers })),
    onSuccess: () => {
      toast.add({
        title: "Password changed",
        description: signOutOthers ? "Other devices signed out." : undefined,
      });
      void queryClient.invalidateQueries({ queryKey: ["security"] });
    },
    onError: (failure) => setErrors({ form: failure.message }),
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const current = formText(form, "current");
    const next = formText(form, "next");
    const confirm = formText(form, "confirm");
    const found: Errors = {};
    if (!current) found.current = "Enter your current password.";
    if (next.length < MIN_PASSWORD) found.next = `Use at least ${MIN_PASSWORD} characters.`;
    else if (next === current) found.next = "Choose a password different from the current one.";
    if (confirm !== next) found.confirm = "The two passwords do not match.";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    change.mutate({ currentPassword: current, newPassword: next }, { onSuccess: () => formElement.reset() });
  }

  if (!hasPassword) {
    return (
      <SettingsSection title="Password">
        <p className="max-w-prose text-sm text-muted">
          You sign in with Microsoft or single sign-on.{" "}
          <TextLink to="/forgot-password">Set a password</TextLink>
        </p>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection title="Password" description={`At least ${MIN_PASSWORD} characters.`}>
      <form method="post" onSubmit={onSubmit} noValidate className="flex max-w-sm flex-col gap-4">
        {/* Lets password managers attach the new password to the right account. */}
        <input type="email" name="username" autoComplete="username" value={email} hidden readOnly />
        <Field label="Current password" error={errors.current}>
          <PasswordInput name="current" autoComplete="current-password" required />
        </Field>
        <Field label="New password" error={errors.next}>
          <PasswordInput name="next" autoComplete="new-password" minLength={MIN_PASSWORD} required />
        </Field>
        <Field label="Repeat new password" error={errors.confirm}>
          <PasswordInput name="confirm" autoComplete="new-password" required />
        </Field>
        <label className="flex items-center gap-2 text-sm text-fg">
          <Checkbox checked={signOutOthers} onCheckedChange={(v) => setSignOutOthers(v === true)} />
          Sign out my other devices
        </label>
        <FormError>{errors.form}</FormError>
        <Button type="submit" variant="primary" className="self-start" disabled={change.isPending}>
          {change.isPending ? <Spinner className="text-on-ink" label="Saving" /> : null}
          Change password
        </Button>
      </form>
    </SettingsSection>
  );
}
