import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Spinner } from "@octavo/ui/spinner";
import { useState } from "react";
import { authClient } from "#/lib/auth-client.ts";

function MicrosoftMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 21 21" aria-hidden>
      <path fill="#f25022" d="M1 1h9v9H1z" />
      <path fill="#7fba00" d="M11 1h9v9h-9z" />
      <path fill="#00a4ef" d="M1 11h9v9H1z" />
      <path fill="#ffb900" d="M11 11h9v9h-9z" />
    </svg>
  );
}

/** "Continue with Microsoft": instance-wide Entra ID sign-in (ENTRA_* variables). */
export function MicrosoftButton({ callbackURL }: { callbackURL: string }) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      variant="secondary"
      size="lg"
      className="w-full"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        const { error } = await authClient.signIn.social({
          provider: "microsoft",
          callbackURL,
          newUserCallbackURL: "/onboarding",
          errorCallbackURL: "/login?error=microsoft",
        });
        // On success the browser is already leaving for Microsoft.
        if (error) setPending(false);
      }}
    >
      {pending ? <Spinner label={m.auth_microsoft_redirecting()} /> : <MicrosoftMark />}
      {m.auth_microsoft_continue()}
    </Button>
  );
}
