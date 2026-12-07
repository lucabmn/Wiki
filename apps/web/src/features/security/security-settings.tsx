import { m } from "@octavo/i18n/messages";
import { useQuery } from "@tanstack/react-query";
import { authCall } from "#/features/auth/auth-call.ts";
import { SettingsPage } from "#/features/settings/settings-page.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { PasskeysSection } from "./passkeys-section.tsx";
import { PasswordSection } from "./password-section.tsx";
import { SessionsSection } from "./sessions-section.tsx";
import { TwoFactorSection } from "./two-factor-section.tsx";

type Overview = { email: string; sessionId: string; twoFactorEnabled: boolean; hasPassword: boolean };

async function loadOverview(): Promise<Overview> {
  const [session, accounts] = await Promise.all([
    authCall(authClient.getSession({ query: { disableCookieCache: true } })),
    authCall(authClient.listAccounts()),
  ]);
  const user = session.user as typeof session.user & { twoFactorEnabled?: boolean | null };
  return {
    email: user.email,
    sessionId: session.session.id,
    twoFactorEnabled: user.twoFactorEnabled === true,
    hasPassword: accounts.some((a) => a.providerId === "credential"),
  };
}

export function SecuritySettings() {
  const overview = useQuery({ queryKey: ["security", "overview"], queryFn: loadOverview });
  return (
    <SettingsPage title={m.common_security()}>
      {overview.isPending ? (
        <p className="text-sm text-muted">{m.common_loading()}</p>
      ) : overview.isError ? (
        <p className="text-sm text-danger">{m.security_error_load()}</p>
      ) : (
        <>
          <PasswordSection hasPassword={overview.data.hasPassword} email={overview.data.email} />
          <TwoFactorSection
            enabled={overview.data.twoFactorEnabled}
            hasPassword={overview.data.hasPassword}
          />
          <PasskeysSection />
          <SessionsSection currentSessionId={overview.data.sessionId} />
        </>
      )}
    </SettingsPage>
  );
}
