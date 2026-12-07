import { apiKeyClient } from "@better-auth/api-key/client";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { passkeyClient } from "@better-auth/passkey/client";
import { ssoClient } from "@better-auth/sso/client";
import { inferAdditionalFields, organizationClient, twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { ac, roles } from "./permissions.ts";

/** Browser/SSR auth client with the client plugins matching the server instance. */
export function createOctavoAuthClient(options: { baseURL?: string; onTwoFactorRedirect?: () => void } = {}) {
  return createAuthClient({
    ...(options.baseURL ? { baseURL: options.baseURL } : {}),
    basePath: "/api/auth",
    plugins: [
      // Mirrors `user.additionalFields` in server.ts, so `updateUser({ locale })` is typed.
      inferAdditionalFields({ user: { locale: { type: "string", required: false } } }),
      organizationClient({ ac, roles }),
      twoFactorClient(
        options.onTwoFactorRedirect ? { onTwoFactorRedirect: options.onTwoFactorRedirect } : {},
      ),
      passkeyClient(),
      apiKeyClient(),
      ssoClient(),
      oauthProviderClient(),
    ],
  });
}

export type OctavoAuthClient = ReturnType<typeof createOctavoAuthClient>;
