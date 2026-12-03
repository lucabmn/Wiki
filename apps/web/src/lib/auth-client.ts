import { createOctavoAuthClient } from "@octavo/auth/client";

/** Browser auth client (sign in/out, 2FA, passkeys, organizations, API keys, SSO, OAuth consent). */
export const authClient = createOctavoAuthClient({
  onTwoFactorRedirect: () => {
    // Keep the query: it carries ?redirect= and any pending OAuth authorisation from an AI client.
    window.location.href = `/two-factor${window.location.search}`;
  },
});
