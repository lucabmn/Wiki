import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Checkbox } from "@octavo/ui/checkbox";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { Spinner } from "@octavo/ui/spinner";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { z } from "zod";
import { AuthLayout } from "#/features/auth/auth-layout.tsx";
import { continuationUrl, FormError, safeRedirect, TextLink } from "#/features/auth/form-bits.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { formText } from "#/lib/form.ts";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/two-factor")({
  // Loose for the same reason as /login: a pending OAuth authorisation rides along in the query.
  validateSearch: z.looseObject({ redirect: z.string().max(2000).optional() }),
  head: () => ({ meta: [{ title: pageTitle(m.auth_two_factor_meta_title()) }] }),
  component: TwoFactorPage,
});

function TwoFactorPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [method, setMethod] = useState<"totp" | "backup">("totp");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const code = formText(form, "code").replace(/\s+/g, "");
    const trustDevice = form.get("trust") === "on";
    if (!code) {
      setError(
        method === "totp" ? m.auth_two_factor_error_code_missing() : m.auth_two_factor_backup_subtitle(),
      );
      return;
    }
    setPending(true);
    setError(null);
    const { data, error: failure } =
      method === "totp"
        ? await authClient.twoFactor.verifyTotp({ code, trustDevice })
        : await authClient.twoFactor.verifyBackupCode({ code, trustDevice });
    if (failure) {
      setPending(false);
      setError(
        failure.status === 429
          ? m.common_error_rate_limited()
          : failure.status === 401 && /two factor|cookie|session/i.test(failure.message ?? "")
            ? m.auth_two_factor_error_timed_out()
            : method === "totp"
              ? m.auth_two_factor_error_code()
              : m.auth_two_factor_error_backup(),
      );
      return;
    }
    const next = continuationUrl(data);
    if (next) return window.location.assign(next);
    queryClient.removeQueries({ queryKey: ["session"] });
    await navigate({ href: safeRedirect(search.redirect) });
  }

  return (
    <AuthLayout
      title={m.auth_two_factor_title()}
      subtitle={method === "totp" ? m.auth_two_factor_totp_subtitle() : m.auth_two_factor_backup_subtitle()}
      footer={<TextLink to="/login">{m.auth_two_factor_other_account()}</TextLink>}
    >
      <form key={method} method="post" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {method === "totp" ? (
          <Field label={m.auth_two_factor_code_label()}>
            <Input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]*"
              maxLength={7}
              enterKeyHint="go"
              className="h-11 text-center font-mono text-lg tracking-[0.3em]"
              required
              autoFocus
            />
          </Field>
        ) : (
          <Field label={m.auth_two_factor_backup_label()}>
            <Input
              name="code"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="go"
              className="font-mono"
              required
              autoFocus
            />
          </Field>
        )}
        <label className="flex items-center gap-2.5 text-sm text-muted">
          <Checkbox name="trust" />
          {m.auth_two_factor_trust()}
        </label>
        <FormError>{error}</FormError>
        <Button type="submit" variant="primary" size="lg" disabled={pending} className="mt-1 w-full">
          {pending ? <Spinner className="text-on-ink" label={m.auth_two_factor_verifying()} /> : null}
          {m.auth_two_factor_submit()}
        </Button>
        <Button
          variant="ghost"
          className="self-center"
          onClick={() => {
            setMethod(method === "totp" ? "backup" : "totp");
            setError(null);
          }}
        >
          {method === "totp" ? m.auth_two_factor_use_backup() : m.auth_two_factor_use_totp()}
        </Button>
      </form>
    </AuthLayout>
  );
}
