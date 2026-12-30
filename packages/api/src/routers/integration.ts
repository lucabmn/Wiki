import { mcpOAuthEnabled, mcpResource } from "@octavo/auth";
import { assert } from "@octavo/core/access";
import { appendAudit } from "@octavo/core/audit";
import {
  aiActivity,
  allowedKeyScopes,
  assertMayCreateApiKey,
  checkCredentialSpaces,
  consentContext,
  listApiKeys,
  listConnections,
  revokeApiKey,
  revokeConnection,
  setConnectionSpaces,
  updateApiKey,
} from "@octavo/core/integrations";
import { workspacePolicy } from "@octavo/core/principal";
import { z } from "zod";
import { authedProcedure } from "../procedures.ts";
import { IdSchema, ScopeSchema } from "../schemas.ts";

const DAY_SECONDS = 24 * 60 * 60;

/** Shared spaces a credential may use; null or left out: every space its person can read. */
const SpaceIdsSchema = z.array(IdSchema).max(200).nullable();

const ApiKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  start: z.string().nullable(),
  scopes: z.array(ScopeSchema),
  spaceIds: z.array(z.string()).nullable(),
  ownerId: z.string(),
  ownerName: z.string(),
  mine: z.boolean(),
  createdAt: z.date(),
  lastUsedAt: z.date().nullable(),
  expiresAt: z.date().nullable(),
});

// Company AI › Access and Settings › API & webhooks. Core rejects API keys and AI clients for everything but status.
const tags = ["Integrations"];

export const integrationRouter = {
  status: authedProcedure
    .route({ method: "GET", path: "/integrations", summary: "AI connection settings", tags })
    .output(
      z.object({
        mcpUrl: z.string(),
        openApiUrl: z.string(),
        oauthAvailable: z.boolean(),
        aiAccessEnabled: z.boolean(),
        aiWriteEnabled: z.boolean(),
        aiWriteReview: z.boolean(),
        /** Workspace switch: AI clients may keep memory in private spaces. */
        aiMemoryEnabled: z.boolean(),
        /** The caller's own memory switch. */
        personalMemoryEnabled: z.boolean(),
        /** Whether the caller chose: "undecided" follows the workspace default. */
        personalMemoryChoice: z.enum(["undecided", "on", "off"]),
        canManage: z.boolean(),
        keyScopes: z.array(ScopeSchema),
      }),
    )
    .handler(async ({ context }) => {
      const workspace = await workspacePolicy(context.db, context.principal);
      const mcpUrl = mcpResource();
      return {
        mcpUrl,
        openApiUrl: mcpUrl.replace(/\/mcp$/, "/api/v1/openapi.json"),
        oauthAvailable: mcpOAuthEnabled(),
        aiAccessEnabled: workspace.aiAccessEnabled,
        aiWriteEnabled: workspace.aiWriteEnabled,
        aiWriteReview: workspace.aiWriteReview,
        aiMemoryEnabled: workspace.aiMemoryEnabled,
        personalMemoryEnabled: workspace.personalMemoryEnabled,
        personalMemoryChoice: workspace.personalMemoryChoice,
        canManage:
          (context.principal.role === "owner" || context.principal.role === "admin") &&
          context.principal.via === "session",
        keyScopes: allowedKeyScopes(context.principal),
      };
    }),

  connections: authedProcedure
    .route({ method: "GET", path: "/integrations/connections", summary: "Connected AI clients", tags })
    .output(
      z.array(
        z.object({
          clientId: z.string(),
          clientName: z.string(),
          clientUri: z.string().nullable(),
          redirectHost: z.string().nullable(),
          userId: z.string(),
          userName: z.string(),
          mine: z.boolean(),
          scopes: z.array(ScopeSchema),
          /** Shared spaces the client may use; null = every space the person can read. */
          spaceIds: z.array(z.string()).nullable(),
          connectedAt: z.date(),
          lastUsedAt: z.date().nullable(),
        }),
      ),
    )
    .handler(({ context }) => listConnections(context.db, context.principal)),

  revokeConnection: authedProcedure
    .route({
      method: "POST",
      path: "/integrations/connections/revoke",
      summary: "Disconnect an AI client",
      tags,
    })
    .input(z.object({ clientId: z.string().min(1).max(512), userId: IdSchema }))
    .output(z.object({ ok: z.literal(true) }))
    .handler(async ({ context, input }) => {
      await revokeConnection(context.db, context.principal, input, context.meta);
      return { ok: true as const };
    }),

  setConnectionSpaces: authedProcedure
    .route({
      method: "PUT",
      path: "/integrations/connections/spaces",
      summary: "Limit an AI client connection to some shared spaces (null: no limit)",
      tags,
    })
    .input(z.object({ clientId: z.string().min(1).max(512), userId: IdSchema, spaceIds: SpaceIdsSchema }))
    .output(z.object({ spaceIds: z.array(z.string()).nullable() }))
    .handler(({ context, input }) => setConnectionSpaces(context.db, context.principal, input, context.meta)),

  activity: authedProcedure
    .route({ method: "GET", path: "/integrations/activity", summary: "Recent AI activity", tags })
    .input(z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }).optional())
    .output(
      z.array(
        z.object({
          id: z.string(),
          action: z.string(),
          actorType: z.enum(["user", "api_key", "oauth_client", "system"]),
          actorLabel: z.string(),
          targetType: z.string().nullable(),
          targetId: z.string().nullable(),
          targetLabel: z.string().nullable(),
          metadata: z.record(z.string(), z.unknown()),
          createdAt: z.date(),
        }),
      ),
    )
    .handler(({ context, input }) => aiActivity(context.db, context.principal, input?.limit)),

  consentRequest: authedProcedure
    .route({
      method: "GET",
      path: "/integrations/consent",
      summary: "Details for the OAuth consent screen",
      tags,
    })
    .input(z.object({ clientId: z.string().min(1).max(2000), redirectUri: z.string().max(2000).optional() }))
    .output(
      z.object({
        client: z.object({
          id: z.string(),
          name: z.string(),
          uri: z.string().nullable(),
          redirectHost: z.string().nullable(),
        }),
        workspaces: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            role: z.string(),
            aiAccessEnabled: z.boolean(),
            aiWriteEnabled: z.boolean(),
            /** Workspace and person both allow AI memory: granting `notes` lets the client write memory. */
            aiMemoryEnabled: z.boolean(),
          }),
        ),
        activeWorkspaceId: z.string(),
      }),
    )
    .handler(async ({ context, input }) => {
      assert(
        context.principal.via === "session",
        "api.browser_only",
        "Open the consent screen in your browser.",
      );
      return {
        ...(await consentContext(context.db, context.principal.userId, input)),
        activeWorkspaceId: context.principal.organizationId,
      };
    }),

  apiKeys: {
    list: authedProcedure
      .route({ method: "GET", path: "/api-keys", summary: "API keys of this workspace", tags })
      .output(z.array(ApiKeySchema))
      .handler(({ context }) => listApiKeys(context.db, context.principal)),

    create: authedProcedure
      .route({ method: "POST", path: "/api-keys", summary: "Create an API key", tags })
      .input(
        z.object({
          name: z.string().trim().min(1).max(60),
          scopes: z.array(ScopeSchema).min(1),
          expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(365)]).nullable(),
          spaceIds: SpaceIdsSchema.optional(),
        }),
      )
      .output(
        z.object({
          id: z.string(),
          name: z.string(),
          key: z.string(),
          expiresAt: z.date().nullable(),
          spaceIds: z.array(z.string()).nullable(),
        }),
      )
      .handler(async ({ context, input }) => {
        const { principal } = context;
        const scopes = [...new Set(input.scopes)];
        assertMayCreateApiKey(principal, scopes);
        const spaceIds = await checkCredentialSpaces(context.db, principal, input.spaceIds);
        const created = await context.auth.api.createApiKey({
          body: {
            userId: principal.userId,
            name: input.name,
            expiresIn: input.expiresInDays ? input.expiresInDays * DAY_SECONDS : null,
            metadata: { organizationId: principal.organizationId, scopes, ...(spaceIds ? { spaceIds } : {}) },
          },
        });
        await appendAudit(
          context.db,
          principal,
          {
            action: "api_key.create",
            target: { type: "api_key", id: created.id, label: input.name },
            metadata: { scopes, expiresInDays: input.expiresInDays, spaceIds },
          },
          context.meta,
        );
        return {
          id: created.id,
          name: input.name,
          key: created.key,
          expiresAt: created.expiresAt ? new Date(created.expiresAt) : null,
          spaceIds,
        };
      }),

    update: authedProcedure
      .route({
        method: "PATCH",
        path: "/api-keys/{id}",
        summary: "Rename one of your API keys or change the spaces it may use",
        tags,
      })
      .input(
        z.object({
          id: IdSchema,
          name: z.string().trim().min(1).max(60).optional(),
          spaceIds: SpaceIdsSchema.optional(),
        }),
      )
      .output(ApiKeySchema)
      .handler(({ context, input: { id, ...rest } }) =>
        updateApiKey(context.db, context.principal, id, rest, context.meta),
      ),

    revoke: authedProcedure
      .route({ method: "POST", path: "/api-keys/{id}/revoke", summary: "Revoke an API key", tags })
      .input(z.object({ id: IdSchema }))
      .output(z.object({ ok: z.literal(true) }))
      .handler(async ({ context, input }) => {
        await revokeApiKey(context.db, context.principal, input.id, context.meta);
        return { ok: true as const };
      }),
  },
};
