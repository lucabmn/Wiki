import { SSO_DEFAULT_ROLES, SsoConfigError } from "@octavo/auth/sso";
import {
  checkDomainVerification,
  createSsoProvider,
  deleteSsoProvider,
  listSsoProviders,
  ssoDomainVerificationRequired,
  type SsoContext,
  startDomainVerification,
  updateSsoProvider,
} from "@octavo/auth/sso-admin";
import { appendAudit } from "@octavo/core/audit";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import type { ApiContext } from "../context.ts";
import { adminProcedure, errorData } from "../procedures.ts";

const RoleSchema = z.enum(SSO_DEFAULT_ROLES);
const Secret = z.string().trim().min(1, "Enter the client secret.").max(2000);
const ClientId = z.string().trim().min(1, "Enter the client ID.").max(500);
const MappingSchema = z.object({
  email: z.string().trim().max(100).optional(),
  name: z.string().trim().max(100).optional(),
  emailVerified: z.string().trim().max(100).optional(),
});
const Common = {
  providerId: z.string().trim().min(1).max(40),
  domains: z.string().trim().min(1).max(2000),
  defaultRole: RoleSchema,
};

const CreateSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("entra"),
    ...Common,
    tenantId: z.string().trim().max(64),
    clientId: ClientId,
    clientSecret: Secret,
  }),
  z.object({
    kind: z.literal("oidc"),
    ...Common,
    issuer: z.string().trim().url("Enter the issuer URL, e.g. https://id.example.com."),
    discoveryUrl: z.string().trim().url().optional(),
    clientId: ClientId,
    clientSecret: Secret,
    scopes: z.array(z.string().trim().min(1).max(100)).max(20),
    mapping: MappingSchema,
  }),
  z.object({
    kind: z.literal("saml"),
    ...Common,
    entryPoint: z.string().trim().url("Enter the identity provider's sign-in URL."),
    idpEntityId: z.string().trim().min(1, "Enter the identity provider's entity ID.").max(500),
    certificate: z.string().trim().min(1, "Paste the signing certificate.").max(20_000),
    emailAttribute: z.string().trim().max(200).optional(),
    nameAttribute: z.string().trim().max(200).optional(),
  }),
]);

const ProviderSchema = z.object({
  providerId: z.string(),
  kind: z.enum(["entra", "oidc", "saml"]),
  issuer: z.string(),
  domains: z.array(z.string()),
  domainVerified: z.boolean(),
  defaultRole: RoleSchema,
  clientId: z.string().nullable(),
  scopes: z.array(z.string()),
  mapping: MappingSchema,
  entryPoint: z.string().nullable(),
  idpEntityId: z.string().nullable(),
  urls: z.object({
    callbackUrl: z.string(),
    acsUrl: z.string(),
    metadataUrl: z.string(),
    spEntityId: z.string(),
  }),
  verificationRecord: z.object({ name: z.string(), domains: z.array(z.string()) }),
});

const ProviderIdInput = z.object({ providerId: z.string().min(1).max(40) });

function ssoContext(context: ApiContext & { principal: { organizationId: string } }): SsoContext {
  return {
    auth: context.auth,
    db: context.db,
    headers: context.headers,
    organizationId: context.principal.organizationId,
  };
}

/** Configuration problems become a 400 with the message the admin can act on. */
async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof SsoConfigError) {
      throw new ORPCError("BAD_REQUEST", {
        message: error.message,
        data: errorData(error.reason, error.details),
      });
    }
    throw error;
  }
}

const tags = ["Single sign-on"];

export const ssoRouter = {
  list: adminProcedure
    .route({ method: "GET", path: "/sso/providers", summary: "Single sign-on providers", tags })
    .output(z.object({ providers: z.array(ProviderSchema), domainVerificationRequired: z.boolean() }))
    .handler(async ({ context }) => ({
      providers: await listSsoProviders(context.db, context.principal.organizationId),
      domainVerificationRequired: ssoDomainVerificationRequired(),
    })),

  create: adminProcedure
    .route({ method: "POST", path: "/sso/providers", summary: "Add a single sign-on provider", tags })
    .input(CreateSchema)
    .output(ProviderSchema)
    .handler(({ context, input }) =>
      guarded(async () => {
        const provider = await createSsoProvider(ssoContext(context), input);
        await appendAudit(
          context.db,
          context.principal,
          {
            action: "sso.provider_create",
            target: { type: "sso_provider", id: provider.providerId, label: provider.providerId },
            metadata: {
              kind: provider.kind,
              issuer: provider.issuer,
              domains: provider.domains,
              defaultRole: provider.defaultRole,
            },
          },
          context.meta,
        );
        return provider;
      }),
    ),

  update: adminProcedure
    .route({
      method: "PATCH",
      path: "/sso/providers/{providerId}",
      summary: "Change a single sign-on provider",
      tags,
    })
    .input(
      ProviderIdInput.extend({
        domains: z.string().trim().max(2000).optional(),
        defaultRole: RoleSchema.optional(),
        clientId: z.string().trim().max(500).optional(),
        clientSecret: z.string().trim().max(2000).optional(),
        scopes: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
        mapping: MappingSchema.optional(),
        entryPoint: z.string().trim().url().optional(),
        certificate: z.string().trim().max(20_000).optional(),
      }),
    )
    .output(ProviderSchema)
    .handler(({ context, input }) =>
      guarded(async () => {
        const { providerId, ...patch } = input;
        const { provider, changed } = await updateSsoProvider(ssoContext(context), providerId, patch);
        if (changed.length) {
          await appendAudit(
            context.db,
            context.principal,
            {
              action: "sso.provider_update",
              target: { type: "sso_provider", id: providerId, label: providerId },
              // Names of changed settings only; secrets never reach the audit log.
              metadata: { changed, domains: provider.domains, defaultRole: provider.defaultRole },
            },
            context.meta,
          );
        }
        return provider;
      }),
    ),

  delete: adminProcedure
    .route({
      method: "DELETE",
      path: "/sso/providers/{providerId}",
      summary: "Remove a single sign-on provider",
      tags,
    })
    .input(ProviderIdInput)
    .output(z.object({ ok: z.literal(true) }))
    .handler(({ context, input }) =>
      guarded(async () => {
        const removed = await deleteSsoProvider(ssoContext(context), input.providerId);
        await appendAudit(
          context.db,
          context.principal,
          {
            action: "sso.provider_delete",
            target: { type: "sso_provider", id: removed.providerId, label: removed.providerId },
            metadata: { kind: removed.kind, domains: removed.domains },
          },
          context.meta,
        );
        return { ok: true as const };
      }),
    ),

  startDomainVerification: adminProcedure
    .route({
      method: "POST",
      path: "/sso/providers/{providerId}/verification",
      summary: "Get the DNS record that proves the domain",
      tags,
    })
    .input(ProviderIdInput)
    .output(z.object({ name: z.string(), value: z.string() }))
    .handler(({ context, input }) =>
      guarded(() => startDomainVerification(ssoContext(context), input.providerId)),
    ),

  verifyDomain: adminProcedure
    .route({
      method: "POST",
      path: "/sso/providers/{providerId}/verify",
      summary: "Check the DNS record and verify the domain",
      tags,
    })
    .input(ProviderIdInput)
    .output(ProviderSchema)
    .handler(({ context, input }) =>
      guarded(async () => {
        const provider = await checkDomainVerification(ssoContext(context), input.providerId);
        await appendAudit(
          context.db,
          context.principal,
          {
            action: "sso.domain_verify",
            target: { type: "sso_provider", id: provider.providerId, label: provider.providerId },
            metadata: { domains: provider.domains },
          },
          context.meta,
        );
        return provider;
      }),
    ),
};
