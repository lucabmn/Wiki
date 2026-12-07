import type { Database } from "@octavo/db";
import { ssoProvider } from "@octavo/db/schema";
import { env } from "@octavo/env";
import { isAPIError } from "better-auth/api";
import { and, asc, eq } from "drizzle-orm";
import type { Auth } from "./server.ts";
import {
  discoverOidc,
  entraEndpoints,
  isEntraIssuer,
  normalizeCertificate,
  type OidcEndpoints,
  parseDomains,
  parseProviderId,
  SSO_TOKEN_PREFIX,
  SsoConfigError,
  type SsoDefaultRole,
  ssoError,
  ssoProvisioningRole,
  ssoUrls,
} from "./sso.ts";

/**
 * Workspace SSO administration. Callers (the `sso.*` API procedures) have already checked that the
 * principal is a workspace admin; Better Auth checks it again inside each endpoint.
 */
export type SsoContext = { auth: Auth; db: Database; headers: Headers; organizationId: string };

type Common = { providerId: string; domains: string; defaultRole: SsoDefaultRole };
export type OidcMapping = {
  email?: string | undefined;
  name?: string | undefined;
  emailVerified?: string | undefined;
};

export type SsoProviderInput =
  | (Common & { kind: "entra"; tenantId: string; clientId: string; clientSecret: string })
  | (Common & {
      kind: "oidc";
      issuer: string;
      discoveryUrl?: string | undefined;
      clientId: string;
      clientSecret: string;
      scopes: string[];
      mapping: OidcMapping;
    })
  | (Common & {
      kind: "saml";
      entryPoint: string;
      idpEntityId: string;
      certificate: string;
      emailAttribute?: string | undefined;
      nameAttribute?: string | undefined;
    });

export type SsoProviderUpdate = {
  domains?: string | undefined;
  defaultRole?: SsoDefaultRole | undefined;
  clientId?: string | undefined;
  clientSecret?: string | undefined;
  scopes?: string[] | undefined;
  mapping?: OidcMapping | undefined;
  entryPoint?: string | undefined;
  certificate?: string | undefined;
};

export type SsoProviderView = {
  providerId: string;
  kind: "entra" | "oidc" | "saml";
  issuer: string;
  domains: string[];
  domainVerified: boolean;
  defaultRole: SsoDefaultRole;
  clientId: string | null;
  scopes: string[];
  mapping: OidcMapping;
  entryPoint: string | null;
  idpEntityId: string | null;
  urls: ReturnType<typeof ssoUrls>;
  verificationRecord: { name: string; domains: string[] };
};

const DEFAULT_SCOPES = ["openid", "email", "profile"];

function parseJson(value: string | null): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (value: unknown) => (typeof value === "string" ? value : null);

function toView(row: typeof ssoProvider.$inferSelect): SsoProviderView {
  const oidc = parseJson(row.oidcConfig);
  const saml = parseJson(row.samlConfig);
  const mapping = (oidc.mapping ?? {}) as OidcMapping;
  const idp = (saml.idpMetadata ?? {}) as Record<string, unknown>;
  const domains = row.domain
    .split(",")
    .map((d) => d.trim())
    .filter(Boolean);
  return {
    providerId: row.providerId,
    kind: row.samlConfig ? "saml" : isEntraIssuer(row.issuer) ? "entra" : "oidc",
    issuer: row.issuer,
    domains,
    domainVerified: row.domainVerified ?? false,
    defaultRole: ssoProvisioningRole(row),
    clientId: str(oidc.clientId),
    scopes: Array.isArray(oidc.scopes) ? (oidc.scopes as string[]) : row.oidcConfig ? DEFAULT_SCOPES : [],
    mapping: { email: mapping.email, name: mapping.name, emailVerified: mapping.emailVerified },
    entryPoint: str(saml.entryPoint),
    idpEntityId: str(idp.entityID),
    urls: ssoUrls(row.providerId),
    verificationRecord: { name: `_${SSO_TOKEN_PREFIX}-${row.providerId}`, domains },
  };
}

/** Better Auth errors carry a user-facing message; surface it as a configuration error. */
async function call<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise;
  } catch (error) {
    if (isAPIError(error)) {
      const body = error.body as { message?: string } | undefined;
      const message = body?.message || error.message;
      // Better Auth's own sentence says more than ours, so it is shown as it is.
      if (message) throw new SsoConfigError(message);
      throw ssoError("sso.rejected", "The identity provider settings were rejected.");
    }
    throw error;
  }
}

async function findOwn(db: Database, organizationId: string, providerId: string) {
  const [row] = await db
    .select()
    .from(ssoProvider)
    .where(and(eq(ssoProvider.providerId, providerId), eq(ssoProvider.organizationId, organizationId)))
    .limit(1);
  if (!row) {
    throw ssoError(
      "sso.provider_not_found",
      "That single sign-on provider does not exist in this workspace.",
    );
  }
  return row;
}

/** Cloud (or AUTH_SSO_DOMAIN_VERIFICATION): a DNS TXT record must prove the domain before sign-ins work. */
export const ssoDomainVerificationRequired = () => env.AUTH_SSO_DOMAIN_VERIFICATION;

export async function listSsoProviders(db: Database, organizationId: string): Promise<SsoProviderView[]> {
  const rows = await db
    .select()
    .from(ssoProvider)
    .where(eq(ssoProvider.organizationId, organizationId))
    .orderBy(asc(ssoProvider.providerId));
  return rows.map(toView);
}

export async function getSsoProvider(db: Database, organizationId: string, providerId: string) {
  return toView(await findOwn(db, organizationId, providerId));
}

function oidcBody(
  endpoints: OidcEndpoints,
  input: { clientId: string; clientSecret: string; scopes: string[]; mapping: OidcMapping },
) {
  const mapping = Object.fromEntries(Object.entries(input.mapping).filter(([, v]) => v?.trim()));
  return {
    clientId: input.clientId.trim(),
    clientSecret: input.clientSecret.trim(),
    skipDiscovery: true,
    discoveryEndpoint: endpoints.discoveryEndpoint,
    authorizationEndpoint: endpoints.authorizationEndpoint,
    tokenEndpoint: endpoints.tokenEndpoint,
    jwksEndpoint: endpoints.jwksEndpoint,
    ...(endpoints.userInfoEndpoint ? { userInfoEndpoint: endpoints.userInfoEndpoint } : {}),
    tokenEndpointAuthentication: endpoints.tokenEndpointAuthentication,
    scopes: input.scopes.length ? input.scopes : DEFAULT_SCOPES,
    pkce: true,
    ...(Object.keys(mapping).length ? { mapping } : {}),
  };
}

export async function createSsoProvider(ctx: SsoContext, input: SsoProviderInput): Promise<SsoProviderView> {
  const providerId = parseProviderId(input.providerId);
  const domain = parseDomains(input.domains).join(",");
  const urls = ssoUrls(providerId);
  let body: Record<string, unknown>;

  if (input.kind === "saml") {
    const entryPoint = input.entryPoint.trim();
    if (!/^https:\/\//.test(entryPoint) && !env.AUTH_TRUSTED_IDP_ORIGINS.includes(safeOrigin(entryPoint))) {
      throw ssoError("sso.saml_url_not_https", "The SAML sign-in URL must start with https://.");
    }
    const mapping = Object.fromEntries(
      Object.entries({ email: input.emailAttribute, name: input.nameAttribute }).filter(([, v]) => v?.trim()),
    );
    body = {
      issuer: urls.spEntityId,
      samlConfig: {
        entryPoint,
        cert: normalizeCertificate(input.certificate),
        callbackUrl: "/home",
        idpMetadata: { entityID: input.idpEntityId.trim() },
        spMetadata: { entityID: urls.spEntityId },
        wantAssertionsSigned: true,
        identifierFormat: "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress",
        ...(Object.keys(mapping).length ? { mapping } : {}),
      },
    };
  } else {
    const endpoints =
      input.kind === "entra"
        ? entraEndpoints(input.tenantId)
        : await discoverOidc({ issuer: input.issuer, discoveryUrl: input.discoveryUrl });
    body = {
      issuer: endpoints.issuer,
      oidcConfig: oidcBody(endpoints, {
        clientId: input.clientId,
        clientSecret: input.clientSecret,
        scopes: input.kind === "oidc" ? input.scopes : DEFAULT_SCOPES,
        mapping: input.kind === "oidc" ? input.mapping : {},
      }),
    };
  }

  await call(
    ctx.auth.api.registerSSOProvider({
      body: { ...body, providerId, domain, organizationId: ctx.organizationId } as never,
      headers: ctx.headers,
    }),
  );
  await ctx.db
    .update(ssoProvider)
    .set({
      defaultRole: input.defaultRole,
      // Self-hosted: providers are added by the instance's own admins, so the domain counts as theirs.
      ...(env.AUTH_SSO_DOMAIN_VERIFICATION ? {} : { domainVerified: true }),
    })
    .where(eq(ssoProvider.providerId, providerId));
  return getSsoProvider(ctx.db, ctx.organizationId, providerId);
}

function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

export async function updateSsoProvider(
  ctx: SsoContext,
  providerId: string,
  patch: SsoProviderUpdate,
): Promise<{ provider: SsoProviderView; changed: string[] }> {
  const row = await findOwn(ctx.db, ctx.organizationId, providerId);
  const changed: string[] = [];
  const body: Record<string, unknown> = { providerId };

  if (patch.domains !== undefined) {
    const domain = parseDomains(patch.domains).join(",");
    if (domain !== row.domain) {
      body.domain = domain;
      changed.push("domains");
    }
  }
  if (row.oidcConfig) {
    const oidc: Record<string, unknown> = {};
    if (patch.clientId?.trim()) oidc.clientId = patch.clientId.trim();
    if (patch.clientSecret?.trim()) oidc.clientSecret = patch.clientSecret.trim();
    if (patch.scopes?.length) oidc.scopes = patch.scopes;
    if (patch.mapping) {
      oidc.mapping = Object.fromEntries(Object.entries(patch.mapping).filter(([, v]) => v?.trim()));
    }
    if (Object.keys(oidc).length) {
      body.oidcConfig = oidc;
      changed.push(...Object.keys(oidc));
    }
  } else if (row.samlConfig) {
    const saml: Record<string, unknown> = {};
    if (patch.entryPoint?.trim()) saml.entryPoint = patch.entryPoint.trim();
    if (patch.certificate?.trim()) saml.cert = normalizeCertificate(patch.certificate);
    if (Object.keys(saml).length) {
      body.samlConfig = saml;
      changed.push(...Object.keys(saml));
    }
  }

  if (Object.keys(body).length > 1) {
    await call(ctx.auth.api.updateSSOProvider({ body: body as never, headers: ctx.headers }));
  }
  const role = patch.defaultRole;
  const domainChanged = changed.includes("domains");
  if ((role && role !== row.defaultRole) || (domainChanged && !env.AUTH_SSO_DOMAIN_VERIFICATION)) {
    await ctx.db
      .update(ssoProvider)
      .set({
        ...(role ? { defaultRole: role } : {}),
        ...(domainChanged && !env.AUTH_SSO_DOMAIN_VERIFICATION ? { domainVerified: true } : {}),
      })
      .where(eq(ssoProvider.id, row.id));
    if (role && role !== row.defaultRole) changed.push("defaultRole");
  }
  return { provider: await getSsoProvider(ctx.db, ctx.organizationId, providerId), changed };
}

export async function deleteSsoProvider(ctx: SsoContext, providerId: string): Promise<SsoProviderView> {
  const view = toView(await findOwn(ctx.db, ctx.organizationId, providerId));
  await call(ctx.auth.api.deleteSSOProvider({ body: { providerId }, headers: ctx.headers }));
  return view;
}

/** The TXT record to publish: `_octavo-<providerId>.<domain>` with value `_octavo-<providerId>=<token>`. */
export async function startDomainVerification(ctx: SsoContext, providerId: string) {
  await findOwn(ctx.db, ctx.organizationId, providerId);
  const result = await call(
    ctx.auth.api.requestDomainVerification({ body: { providerId }, headers: ctx.headers }),
  );
  const name = `_${SSO_TOKEN_PREFIX}-${providerId}`;
  return {
    name,
    value: `${name}=${(result as { domainVerificationToken: string }).domainVerificationToken}`,
  };
}

export async function checkDomainVerification(ctx: SsoContext, providerId: string): Promise<SsoProviderView> {
  await findOwn(ctx.db, ctx.organizationId, providerId);
  await call(ctx.auth.api.verifyDomain({ body: { providerId }, headers: ctx.headers }));
  return getSsoProvider(ctx.db, ctx.organizationId, providerId);
}
