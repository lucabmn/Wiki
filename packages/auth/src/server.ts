import { apiKey } from "@better-auth/api-key";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { passkey } from "@better-auth/passkey";
import { sso } from "@better-auth/sso";
import type { Database } from "@octavo/db";
import * as schema from "@octavo/db/schema";
import { env } from "@octavo/env";
import { asLocale, getLocale, type Locale, localeFromCookieHeader, locales } from "@octavo/i18n/locale";
import { m } from "@octavo/i18n/messages";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { setSessionCookie } from "better-auth/cookies";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { haveIBeenPwned, jwt, organization, twoFactor } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { auditAuthEvent, auditTwoFactorEnabled, type HookContext, rememberPreviousRole } from "./audit.ts";
import { actionMail, sendMail } from "./mail.ts";
import { ac, isWorkspaceRole, roles } from "./permissions.ts";
import { SSO_DISABLED_HTTP_PATHS, SSO_TOKEN_PREFIX, ssoProvisioningRole, ssoTargetWorkspace } from "./sso.ts";
import { firstMembership, maySignUp, provisionWorkspaceFor } from "./workspace.ts";

export const API_KEY_PREFIX = "oct_";
export const MCP_SCOPES = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "wiki:read",
  "wiki:write",
  "notes",
] as const;
export const mcpResource = () => `${env.APP_URL}/mcp`;

/** The MCP OAuth provider requires an HTTPS resource URL (plain HTTP only on loopback). */
export function mcpOAuthEnabled(): boolean {
  const { protocol, hostname } = new URL(env.APP_URL);
  return protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
}

/** Access-token claim naming the workspace an OAuth grant is bound to (chosen on the consent screen). */
export const WORKSPACE_CLAIM = "octavo_org";

function oauthPlugins(db: Database) {
  if (!mcpOAuthEnabled()) {
    console.warn("[auth] APP_URL is not HTTPS: the MCP OAuth provider is disabled (API keys still work).");
    return [];
  }
  return [
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      loginPage: "/login",
      consentPage: "/oauth/consent",
      resource: mcpResource(),
      scopes: [...MCP_SCOPES],
      // Claude custom connectors and Langdock still register via DCR; CIMD covers newer clients.
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationDefaultApplicationType: "infer",
      // Clients may ask for write access and private notes; the person decides on the consent screen.
      clientRegistrationDefaultScopes: [
        "openid",
        "profile",
        "offline_access",
        "wiki:read",
        "wiki:write",
        "notes",
      ],
      // Each grant is bound to the workspace that is active when the person consents.
      postLogin: {
        page: "/oauth/consent",
        shouldRedirect: () => false,
        consentReferenceId: async ({ user, session }) =>
          (session as { activeOrganizationId?: string | null }).activeOrganizationId ??
          (await firstMembership(db, user.id)),
      },
      customAccessTokenClaims: ({ referenceId }) => (referenceId ? { [WORKSPACE_CLAIM]: referenceId } : {}),
    }),
    cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
  ];
}

/**
 * The language of a mail: the one stored on the recipient's account, else the one of the request that
 * triggers it (the acting person's cookie), else the default.
 */
const mailLocale = (stored: unknown): Locale => asLocale(stored) ?? getLocale();

/** Workspace roles are single values; Better Auth would also accept lists and its default "member". */
function assertWorkspaceRole(role: unknown) {
  if (!isWorkspaceRole(role)) {
    throw new APIError("BAD_REQUEST", {
      message: "Choose one of the roles owner, admin, editor or viewer.",
      code: "INVALID_WORKSPACE_ROLE",
    });
  }
}

export type AuthHooks = {
  /**
   * After a sign-in through an identity provider (Microsoft, SSO), while its access token is fresh. May
   * return a new picture for the person; it must not throw.
   */
  onProviderSignIn?: (userId: string) => Promise<{ image: string | null } | undefined>;
};

export function createAuth(db: Database, hooks: AuthHooks = {}) {
  const signUpPaths = ["/sign-up/email", "/callback/", "/oauth2/callback/", "/sso/callback/"];
  // Users whose first verified TOTP code switches 2FA on (seen before, recorded after the request).
  const enablingTwoFactor = new Set<string>();

  return betterAuth({
    appName: "Octavo",
    baseURL: env.APP_URL,
    basePath: "/api/auth",
    telemetry: { enabled: false },
    secret: env.BETTER_AUTH_SECRET,
    // Operator-listed internal identity providers may be contacted by single sign-on.
    trustedOrigins: [env.APP_URL, ...env.AUTH_TRUSTED_IDP_ORIGINS],
    database: drizzleAdapter(db, { provider: "pg", schema }),
    // The JWT plugin's /token route would mint session JWTs signed with the OAuth key; MCP needs none.
    // SSO providers are managed through the audited, SSRF-guarded `sso.*` API procedures only.
    disabledPaths: ["/token", ...SSO_DISABLED_HTTP_PATHS],
    advanced: {
      useSecureCookies: env.isHttps,
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", secure: env.isHttps },
      ipAddress: {
        // Set by the HTTP entry (server.ts), from the socket or, with TRUST_PROXY, from X-Forwarded-For.
        ipAddressHeaders: ["x-octavo-client-ip"],
      },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 120,
      customRules: {
        "/sign-in/*": { window: 60, max: 10 },
        "/sign-up/*": { window: 300, max: 5 },
        "/two-factor/*": { window: 60, max: 10 },
        "/passkey/*": { window: 60, max: 20 },
        "/request-password-reset": { window: 300, max: 5 },
        "/reset-password": { window: 300, max: 10 },
        "/send-verification-email": { window: 300, max: 3 },
        "/change-password": { window: 300, max: 5 },
        "/organization/invite-member": { window: 60, max: 20 },
        "/oauth2/register": { window: 60, max: 10 },
      },
    },
    session: {
      expiresIn: 14 * 24 * 60 * 60,
      // Rolling sessions: the expiry moves forward at most once a day of activity.
      updateAge: 24 * 60 * 60,
      // Sensitive changes (e.g. deleting the account) need a sign-in from the last 12 hours.
      freshAge: 12 * 60 * 60,
      cookieCache: { enabled: true, maxAge: 60 },
    },
    user: {
      additionalFields: {
        // Interface language. Null on accounts that never had one (older accounts): the cookie and the default decide.
        locale: { type: "string", required: false, validator: { input: z.enum(locales).nullable() } },
      },
    },
    account: {
      // Never link a Microsoft or SSO identity to an existing account on an unverified email claim.
      accountLinking: { enabled: true, trustedProviders: [], allowDifferentEmails: false },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const body = (ctx.body ?? {}) as Record<string, unknown>;
        if (ctx.path === "/organization/invite-member") assertWorkspaceRole(body.role);
        if (ctx.path === "/organization/update-member-role") {
          assertWorkspaceRole(body.role);
          if (typeof body.memberId === "string") await rememberPreviousRole(db, body.memberId);
        }
        if (ctx.path === "/two-factor/verify-totp") {
          const session = await getSessionFromCtx(ctx).catch(() => null);
          if (session && !session.user.twoFactorEnabled) enablingTwoFactor.add(session.user.id);
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        // Account-creating paths make the workspace in the user-created hook, which runs after the session
        // exists: point the new session at it. (Not on password sign-in, where 2FA may withhold the session.)
        const fresh = ctx.context.newSession;
        if (
          fresh &&
          !fresh.session.activeOrganizationId &&
          signUpPaths.some((p) => (ctx.path ?? "").startsWith(p))
        ) {
          const organizationId = await firstMembership(db, fresh.user.id);
          if (organizationId) {
            const updated = await ctx.context.internalAdapter.updateSession(fresh.session.token, {
              activeOrganizationId: organizationId,
            });
            if (updated) {
              const session = { ...fresh.session, ...updated };
              ctx.context.setNewSession({ session, user: fresh.user });
              await setSessionCookie(ctx, { session, user: fresh.user });
            }
          }
        }
        const signedIn = ctx.context.newSession;
        if (hooks.onProviderSignIn && signedIn && /^\/(sso\/)?callback\//.test(ctx.path ?? "")) {
          const changed = await hooks.onProviderSignIn(signedIn.user.id).catch(() => undefined);
          if (changed) {
            // The session cookie caches the user: it must carry the new picture.
            const user = { ...signedIn.user, image: changed.image };
            ctx.context.setNewSession({ session: signedIn.session, user });
            await setSessionCookie(ctx, { session: signedIn.session, user });
          }
        }
        let hookCtx = ctx as unknown as HookContext;
        // Endpoints with their own session middleware (organization, passkey) leave the hook context without it.
        if (
          !hookCtx.context.session &&
          !hookCtx.context.newSession &&
          !(ctx.context.returned instanceof Error)
        ) {
          const session = await getSessionFromCtx(ctx).catch(() => null);
          if (session) hookCtx = { ...hookCtx, context: { ...hookCtx.context, session } };
        }
        if (ctx.path === "/two-factor/verify-totp" && !(ctx.context.returned instanceof Error)) {
          const userId = (ctx.context.session ?? ctx.context.newSession)?.user.id;
          if (userId && enablingTwoFactor.delete(userId)) await auditTwoFactorEnabled(db, hookCtx, userId);
        }
        // Auditing must never turn a successful sign-in into an error.
        await auditAuthEvent(db, hookCtx).catch((error: unknown) => console.error("[audit]", error));
      }),
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 256,
      requireEmailVerification: env.AUTH_REQUIRE_EMAIL_VERIFICATION,
      revokeSessionsOnPasswordReset: true,
      // Links open our own pages, which act only on a click (mail scanners never spend a token).
      sendResetPassword: async ({ user, token }) => {
        const locale = mailLocale((user as { locale?: unknown }).locale);
        await sendMail({
          to: user.email,
          subject: m.email_reset_subject({}, { locale }),
          ...actionMail(
            m.email_reset_body({}, { locale }),
            m.email_reset_action({}, { locale }),
            `${env.APP_URL}/reset-password?token=${encodeURIComponent(token)}`,
          ),
        });
      },
    },
    emailVerification: {
      sendOnSignUp: env.AUTH_REQUIRE_EMAIL_VERIFICATION,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, token }) => {
        const locale = mailLocale((user as { locale?: unknown }).locale);
        await sendMail({
          to: user.email,
          subject: m.email_verify_subject({}, { locale }),
          ...actionMail(
            m.email_verify_body({ email: user.email }, { locale }),
            m.email_verify_action({}, { locale }),
            `${env.APP_URL}/verify-email?token=${encodeURIComponent(token)}`,
          ),
        });
      },
    },
    socialProviders: env.entraEnabled
      ? {
          microsoft: {
            clientId: env.ENTRA_CLIENT_ID as string,
            clientSecret: env.ENTRA_CLIENT_SECRET as string,
            tenantId: env.ENTRA_TENANT_ID as string,
            prompt: "select_account",
            // Octavo fetches the photo itself after sign-in and stores it as a file, not as a data URL.
            disableProfilePhoto: true,
          },
        }
      : {},
    databaseHooks: {
      user: {
        create: {
          before: async (candidate, ctx) => {
            const path = ctx?.path ?? "";
            const viaSignUp = signUpPaths.some((p) => path.startsWith(p));
            // SSO sign-ins are governed by the organization's verified domain, not by the signup policy.
            if (viaSignUp && !path.startsWith("/sso/") && !(await maySignUp(db, candidate.email))) {
              throw new APIError("FORBIDDEN", {
                message: "Sign-up is closed. Ask a workspace admin for an invitation.",
                code: "SIGNUP_CLOSED",
              });
            }
            // The language the sign-up screens were shown in (the cookie) moves into the new account.
            const locale = localeFromCookieHeader(ctx?.headers?.get("cookie")) ?? null;
            return { data: { ...candidate, email: candidate.email.toLowerCase(), locale } };
          },
          after: async (created, ctx) => {
            // SSO places the user in the provider's workspace itself (organization provisioning).
            if ((ctx?.path ?? "").startsWith("/sso/")) return;
            await provisionWorkspaceFor(db, created);
          },
        },
      },
      session: {
        create: {
          before: async (session, ctx) => {
            // SSO adds the membership right after creating the session: start in the provider's workspace.
            const organizationId =
              (await firstMembership(db, session.userId)) ??
              (await ssoTargetWorkspace(db, ctx?.path, ctx?.params));
            return organizationId
              ? { data: { ...session, activeOrganizationId: organizationId } }
              : undefined;
          },
        },
      },
    },
    plugins: [
      organization({
        ac,
        roles,
        creatorRole: "owner",
        allowUserToCreateOrganization: env.DEPLOYMENT_MODE === "cloud",
        invitationExpiresIn: 7 * 24 * 60 * 60,
        sendInvitationEmail: async ({ id, email, inviter, organization: org }) => {
          // The invited person may already have an account with a language; otherwise the inviter's is used.
          const [recipient] = await db
            .select({ locale: schema.user.locale })
            .from(schema.user)
            .where(eq(schema.user.email, email.toLowerCase()))
            .limit(1);
          const locale = mailLocale(recipient?.locale ?? (inviter.user as { locale?: unknown }).locale);
          const names = { inviter: inviter.user.name, workspace: org.name };
          await sendMail({
            to: email,
            subject: m.email_invite_subject(names, { locale }),
            ...actionMail(
              m.email_invite_body({ ...names, inviterEmail: inviter.user.email }, { locale }),
              m.email_invite_action({}, { locale }),
              `${env.APP_URL}/invite/${id}`,
            ),
          });
        },
      }),
      twoFactor({
        issuer: "Octavo",
        backupCodeOptions: { amount: 10, length: 10 },
        trustDeviceMaxAge: 30 * 24 * 60 * 60,
      }),
      passkey({ rpID: new URL(env.APP_URL).hostname, rpName: "Octavo", origin: env.APP_URL }),
      apiKey({
        defaultPrefix: API_KEY_PREFIX,
        enableMetadata: true,
        apiKeyHeaders: ["x-api-key"],
        rateLimit: { enabled: true, timeWindow: 60_000, maxRequests: 300 },
      }),
      sso({
        // Always on: self-hosted providers are marked verified when an admin creates them
        // (unless AUTH_SSO_DOMAIN_VERIFICATION), cloud workspaces prove the domain with a DNS TXT record.
        domainVerification: { enabled: true, tokenPrefix: SSO_TOKEN_PREFIX },
        providersLimit: 25,
        organizationProvisioning: {
          // Better Auth types this as member|admin; Octavo stores its own per-provider default role.
          getRole: async ({ provider }) => ssoProvisioningRole(provider) as "member",
        },
        saml: {
          requireTimestamps: true,
          algorithms: { onDeprecated: "reject" },
        },
        schema: {
          ssoProvider: {
            additionalFields: {
              defaultRole: { type: "string", required: false, input: false, defaultValue: "viewer" },
            },
          },
        },
      }),
      ...(env.AUTH_BREACHED_PASSWORD_CHECK
        ? [
            haveIBeenPwned({
              customPasswordCompromisedMessage:
                "This password appears in a known data breach. Choose a different one.",
            }),
          ]
        : []),
      ...oauthPlugins(db),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type AuthSession = NonNullable<Awaited<ReturnType<Auth["api"]["getSession"]>>>;
