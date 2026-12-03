import { Button } from "@octavo/ui/button";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { Spinner } from "@octavo/ui/spinner";
import { Fingerprint, Buildings } from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { authClient } from "#/lib/auth-client.ts";
import { formText } from "#/lib/form.ts";
import type { AuthScreenConfig } from "./auth-server.ts";
import {
  continuationUrl,
  Divider,
  FormError,
  PasswordInput,
  signInErrorMessage,
  TextLink,
} from "./form-bits.tsx";
import { MicrosoftButton } from "./microsoft-button.tsx";

type Mode = "password" | "sso";

const CALLBACK_ERRORS: Record<string, string> = {
  sso: "Single sign-on did not complete. Try again or use your password.",
  microsoft: "Microsoft sign-in did not complete. New here? Ask an admin for an invitation.",
};

export function LoginForm({
  config,
  redirectTo,
  callbackError,
}: {
  config: AuthScreenConfig;
  redirectTo: string;
  callbackError?: string | undefined;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>("password");
  const [error, setError] = useState<string | null>(
    callbackError ? (CALLBACK_ERRORS[callbackError] ?? CALLBACK_ERRORS.sso ?? null) : null,
  );
  const [pending, setPending] = useState<"password" | "sso" | "passkey" | null>(null);

  async function finish(data: unknown) {
    const next = continuationUrl(data);
    if (next) {
      // A pending OAuth authorisation (an AI client connecting) continues on the server.
      window.location.assign(next);
      return;
    }
    queryClient.removeQueries({ queryKey: ["session"] });
    await navigate({ href: redirectTo });
  }

  // Offer saved passkeys in the email field's autofill (conditional mediation) where supported.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const capable =
        typeof PublicKeyCredential !== "undefined" &&
        (await PublicKeyCredential.isConditionalMediationAvailable?.().catch(() => false));
      if (!capable || cancelled) return;
      const { data, error: failure } = await authClient.signIn.passkey({ autoFill: true });
      if (!cancelled && data && !failure) await finish(data);
    })();
    return () => {
      cancelled = true;
    };
    // Runs once on mount; `finish` only reads the latest props at call time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending("password");
    setError(null);
    const { data, error: failure } = await authClient.signIn.email({
      email: formText(form, "email").trim(),
      password: formText(form, "password"),
    });
    if (failure) {
      setPending(null);
      setError(signInErrorMessage(failure));
      return;
    }
    // With 2FA on, the client plugin has already sent the browser to /two-factor.
    if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) return;
    await finish(data);
  }

  async function onSso(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = formText(new FormData(event.currentTarget), "email").trim();
    setPending("sso");
    setError(null);
    const { error: failure } = await authClient.signIn.sso({
      email,
      callbackURL: redirectTo,
      newUserCallbackURL: "/onboarding",
      errorCallbackURL: "/login?error=sso",
    });
    if (failure) {
      setPending(null);
      setError(
        failure.status === 404
          ? "No single sign-on for this email domain. Use your password."
          : failure.status === 429
            ? "Too many attempts. Wait a minute, then try again."
            : "Single sign-on is not available right now.",
      );
    }
    // Success: the browser is on its way to the identity provider.
  }

  async function onPasskey() {
    setPending("passkey");
    setError(null);
    const { data, error: failure } = await authClient.signIn.passkey();
    if (failure) {
      setPending(null);
      setError(
        failure.status === 429
          ? "Too many attempts. Wait a minute, then try again."
          : "Passkey not accepted. Try again or use your password.",
      );
      return;
    }
    await finish(data);
  }

  if (mode === "sso") {
    return (
      <div className="flex flex-col gap-5">
        <form method="post" onSubmit={onSso} className="flex flex-col gap-4">
          <Field label="Work email">
            <Input
              name="email"
              type="email"
              autoComplete="username"
              spellCheck={false}
              enterKeyHint="go"
              required
              autoFocus
            />
          </Field>
          <FormError>{error}</FormError>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            disabled={pending !== null}
            className="mt-1 w-full"
          >
            {pending === "sso" ? <Spinner className="text-on-ink" label="Redirecting" /> : null}
            Continue
          </Button>
        </form>
        <Button
          variant="ghost"
          size="md"
          className="self-center"
          onClick={() => {
            setMode("password");
            setError(null);
          }}
        >
          Use password
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <form method="post" onSubmit={onPassword} className="flex flex-col gap-4">
        <Field label="Email">
          <Input
            name="email"
            type="email"
            autoComplete="username webauthn"
            spellCheck={false}
            enterKeyHint="next"
            required
            autoFocus
          />
        </Field>
        <Field label="Password">
          <PasswordInput name="password" autoComplete="current-password" enterKeyHint="go" required />
        </Field>
        <TextLink to="/forgot-password" className="-mt-2 self-end text-xs text-muted">
          Forgot password?
        </TextLink>
        <FormError>{error}</FormError>
        <Button type="submit" variant="primary" size="lg" disabled={pending !== null} className="mt-1 w-full">
          {pending === "password" ? <Spinner className="text-on-ink" label="Signing in" /> : null}
          Sign in
        </Button>
      </form>
      <Divider>or</Divider>
      <div className="flex flex-col gap-2">
        {config.entraEnabled ? <MicrosoftButton callbackURL={redirectTo} /> : null}
        <Button
          variant="secondary"
          size="lg"
          className="w-full"
          disabled={pending !== null}
          onClick={onPasskey}
        >
          {pending === "passkey" ? <Spinner label="Waiting for passkey" /> : <Fingerprint size={18} />}
          Sign in with a passkey
        </Button>
        {config.ssoEnabled ? (
          <Button
            variant="secondary"
            size="lg"
            className="w-full"
            disabled={pending !== null}
            onClick={() => {
              setMode("sso");
              setError(null);
            }}
          >
            <Buildings size={18} />
            Sign in with SSO
          </Button>
        ) : null}
      </div>
    </div>
  );
}
