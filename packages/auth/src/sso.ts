import type { Database } from "@octavo/db";
import { ssoProvider } from "@octavo/db/schema";
import { env } from "@octavo/env";
import { eq } from "drizzle-orm";
import { isWorkspaceRole, type WorkspaceRole } from "./permissions.ts";
import type { SsoErrorDetails, SsoErrorReason } from "./reasons.ts";
import { fetchJsonSafely, type OutboundPolicy, UnsafeUrlError, assertSafeUrl } from "./ssrf.ts";

/** Better Auth SSO routes that change providers; only the audited `sso.*` API procedures call them. */
export const SSO_DISABLED_HTTP_PATHS = [
  "/sso/register",
  "/sso/update-provider",
  "/sso/delete-provider",
  "/sso/request-domain-verification",
  "/sso/verify-domain",
];

/** DNS TXT record name prefix for domain verification: `_octavo-<providerId>.<domain>`. */
export const SSO_TOKEN_PREFIX = "octavo";

/** Roles a provider may give new members. Owners are only ever made by another owner. */
export const SSO_DEFAULT_ROLES = ["admin", "editor", "viewer"] as const satisfies readonly WorkspaceRole[];
export type SsoDefaultRole = (typeof SSO_DEFAULT_ROLES)[number];

export function ssoProvisioningRole(provider: object): SsoDefaultRole {
  const role = "defaultRole" in provider ? provider.defaultRole : undefined;
  return isWorkspaceRole(role) && role !== "owner" ? role : "viewer";
}

/** On an SSO callback, the workspace the provider belongs to (where the new member is about to be placed). */
export async function ssoTargetWorkspace(
  db: Database,
  path: string | undefined,
  params: unknown,
): Promise<string | undefined> {
  if (!path || !/^\/sso\/(callback|saml2\/sp\/acs)\//.test(path)) return undefined;
  const providerId = (params as { providerId?: unknown } | undefined)?.providerId;
  if (typeof providerId !== "string") return undefined;
  const [row] = await db
    .select({ organizationId: ssoProvider.organizationId })
    .from(ssoProvider)
    .where(eq(ssoProvider.providerId, providerId))
    .limit(1);
  return row?.organizationId ?? undefined;
}

/** A configuration problem the admin can act on. Without a reason the message is all there is to show. */
export class SsoConfigError extends Error {
  readonly reason: SsoErrorReason | undefined;
  readonly details: Record<string, unknown> | undefined;

  constructor(message: string, reason?: SsoErrorReason, details?: Record<string, unknown>) {
    super(message);
    this.name = "SsoConfigError";
    this.reason = reason;
    this.details = details;
  }
}

/** A configuration error with its reason; the details are checked against what the reason interpolates. */
export const ssoError = <R extends keyof SsoErrorDetails>(
  reason: R,
  message: string,
  ...[details]: SsoErrorDetails[R] extends undefined ? [] : [details: SsoErrorDetails[R]]
) => new SsoConfigError(message, reason, details);

export const outboundPolicy = (): OutboundPolicy => ({ trustedOrigins: env.AUTH_TRUSTED_IDP_ORIGINS });

const authBase = () => `${env.APP_URL}/api/auth`;

/** The URLs an admin copies into the identity provider. */
export function ssoUrls(providerId: string) {
  const id = encodeURIComponent(providerId);
  const metadataUrl = `${authBase()}/sso/saml2/sp/metadata?providerId=${id}`;
  return {
    callbackUrl: `${authBase()}/sso/callback/${id}`,
    acsUrl: `${authBase()}/sso/saml2/sp/acs/${id}`,
    metadataUrl,
    // Better Auth uses the provider's issuer as the SAML service provider entity ID.
    spEntityId: metadataUrl,
  };
}

const PROVIDER_ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

export function parseProviderId(value: string): string {
  const id = value.trim().toLowerCase();
  if (!PROVIDER_ID.test(id)) {
    throw ssoError(
      "sso.provider_id_invalid",
      "Use 1–40 lowercase letters, digits or dashes for the provider ID, e.g. fernhill-entra.",
    );
  }
  // Better Auth reserves the IDs of built-in sign-in methods.
  if (["credential", "email", "microsoft", "google", "github", "apple"].includes(id)) {
    throw ssoError("sso.provider_id_reserved", `"${id}" is reserved. Choose another provider ID.`, { id });
  }
  return id;
}

const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
// Shared mailbox domains: an SSO provider must never claim everybody's address.
const PUBLIC_MAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "gmx.de",
  "gmx.net",
  "web.de",
  "aol.com",
]);

const MAX_DOMAINS = 20;

/** "fernhill.example, Fernhill.dev" → ["fernhill.example", "fernhill.dev"]. */
export function parseDomains(input: string): string[] {
  const domains = [
    ...new Set(
      input
        .split(/[\s,;]+/)
        .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
        .filter(Boolean),
    ),
  ];
  if (domains.length === 0)
    throw ssoError("sso.domains_missing", "Enter at least one email domain, e.g. fernhill.example.");
  if (domains.length > MAX_DOMAINS) {
    throw ssoError("sso.domains_too_many", `Use at most ${MAX_DOMAINS} email domains per provider.`, {
      max: MAX_DOMAINS,
    });
  }
  for (const domain of domains) {
    if (!DOMAIN.test(domain)) {
      throw ssoError("sso.domain_invalid", `"${domain}" is not a valid email domain.`, { domain });
    }
    if (PUBLIC_MAIL_DOMAINS.has(domain)) {
      throw ssoError(
        "sso.domain_public",
        `${domain} is a public mail service and cannot be tied to single sign-on.`,
        { domain },
      );
    }
  }
  return domains;
}

const TENANT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type OidcEndpoints = {
  issuer: string;
  discoveryEndpoint: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksEndpoint: string;
  userInfoEndpoint?: string;
  tokenEndpointAuthentication: "client_secret_basic" | "client_secret_post";
};

/**
 * Microsoft Entra ID (single tenant). The endpoints follow Microsoft's fixed layout, so no request is made;
 * the tenant must be the directory (tenant) ID because the token issuer contains it.
 */
export function entraEndpoints(tenantId: string): OidcEndpoints {
  const tenant = tenantId.trim().toLowerCase();
  if (!TENANT_ID.test(tenant)) {
    throw ssoError(
      "sso.tenant_id_invalid",
      "Enter the Directory (tenant) ID from the app's Overview page in Entra: 36 characters like 0f1e2d3c-….",
    );
  }
  const base = `https://login.microsoftonline.com/${tenant}`;
  return {
    issuer: `${base}/v2.0`,
    discoveryEndpoint: `${base}/v2.0/.well-known/openid-configuration`,
    authorizationEndpoint: `${base}/oauth2/v2.0/authorize`,
    tokenEndpoint: `${base}/oauth2/v2.0/token`,
    jwksEndpoint: `${base}/discovery/v2.0/keys`,
    userInfoEndpoint: "https://graph.microsoft.com/oidc/userinfo",
    tokenEndpointAuthentication: "client_secret_post",
  };
}

export function isEntraIssuer(issuer: string): boolean {
  return /^https:\/\/login\.microsoftonline\.com\/[0-9a-f-]{36}\/v2\.0$/i.test(issuer);
}

const trimSlash = (url: string) => url.replace(/\/+$/, "");

/** Reads the provider's discovery document through the SSRF guard and checks it belongs to the issuer. */
export async function discoverOidc(
  input: { issuer: string; discoveryUrl?: string | undefined },
  policy: OutboundPolicy = outboundPolicy(),
  fetchImpl: typeof fetch = fetch,
): Promise<OidcEndpoints> {
  const issuer = trimSlash(input.issuer.trim());
  try {
    assertSafeUrl(issuer, policy, "issuer");
    const discoveryEndpoint = input.discoveryUrl?.trim() || `${issuer}/.well-known/openid-configuration`;
    const doc = (await fetchJsonSafely(discoveryEndpoint, policy, "discovery", fetchImpl)) as Record<
      string,
      unknown
    >;
    const field = (name: string) => (typeof doc[name] === "string" ? (doc[name] as string) : undefined);
    if (trimSlash(field("issuer") ?? "") !== issuer) {
      const found = field("issuer") ?? "unknown";
      throw ssoError(
        "sso.issuer_mismatch",
        `The discovery document belongs to the issuer "${found}", not "${issuer}". Use exactly the issuer the provider publishes.`,
        { found, expected: issuer },
      );
    }
    const authorizationEndpoint = field("authorization_endpoint");
    const tokenEndpoint = field("token_endpoint");
    const jwksEndpoint = field("jwks_uri");
    if (!authorizationEndpoint || !tokenEndpoint || !jwksEndpoint) {
      throw ssoError(
        "sso.discovery_incomplete",
        "The discovery document lacks the authorization, token or keys endpoint.",
      );
    }
    const userInfoEndpoint = field("userinfo_endpoint");
    for (const [label, url] of [
      ["authorization_endpoint", authorizationEndpoint],
      ["token_endpoint", tokenEndpoint],
      ["keys_endpoint", jwksEndpoint],
      ...(userInfoEndpoint ? ([["userinfo_endpoint", userInfoEndpoint]] as const) : []),
    ] as const) {
      assertSafeUrl(url, policy, label);
    }
    const methods = Array.isArray(doc.token_endpoint_auth_methods_supported)
      ? (doc.token_endpoint_auth_methods_supported as unknown[])
      : ["client_secret_basic"];
    const tokenEndpointAuthentication = methods.includes("client_secret_basic")
      ? "client_secret_basic"
      : methods.includes("client_secret_post")
        ? "client_secret_post"
        : null;
    if (!tokenEndpointAuthentication) {
      throw ssoError(
        "sso.token_auth_unsupported",
        "The provider accepts neither client_secret_basic nor client_secret_post.",
      );
    }
    return {
      issuer,
      discoveryEndpoint,
      authorizationEndpoint,
      tokenEndpoint,
      jwksEndpoint,
      ...(userInfoEndpoint ? { userInfoEndpoint } : {}),
      tokenEndpointAuthentication,
    };
  } catch (error) {
    if (error instanceof UnsafeUrlError) throw new SsoConfigError(error.message, error.reason, error.details);
    throw error;
  }
}

/** A PEM certificate, accepting a bare base64 body as pasted from many admin consoles. */
export function normalizeCertificate(input: string): string {
  const body = input.replace(/-----(BEGIN|END) CERTIFICATE-----/g, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+=*$/.test(body) || body.length < 200) {
    throw ssoError(
      "sso.certificate_invalid",
      "Paste the identity provider's signing certificate (PEM or base64).",
    );
  }
  const lines = body.match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join("\n")}\n-----END CERTIFICATE-----`;
}
