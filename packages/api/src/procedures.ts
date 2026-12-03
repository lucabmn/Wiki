import { API_KEY_PREFIX } from "@octavo/auth";
import { aiAccessAllowed, canManageWorkspace } from "@octavo/core/access";
import { DomainError } from "@octavo/core/errors";
import {
  hasScope,
  type Principal,
  principalFromApiKey,
  principalFromSession,
  workspacePolicy,
} from "@octavo/core/principal";
import { ORPCError, os } from "@orpc/server";
import type { ApiContext } from "./context.ts";

const STATUS = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  INVALID: "BAD_REQUEST",
} as const;

const base = os.$context<ApiContext>();

/** Maps domain errors to oRPC errors (and so to HTTP status codes); everything else stays a 500. */
const errorMapping = base.middleware(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error instanceof DomainError) {
      throw new ORPCError(STATUS[error.code], { message: error.message, data: error.details, cause: error });
    }
    throw error;
  }
});

export const publicProcedure = base.use(errorMapping);

function bearerApiKey(headers: Headers): string | null {
  const header = headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ")
    ? header.slice(7).trim()
    : headers.get("x-api-key");
  return token?.startsWith(API_KEY_PREFIX) ? token : null;
}

export async function resolvePrincipal(context: ApiContext): Promise<Principal> {
  const apiKey = bearerApiKey(context.headers);
  if (apiKey) {
    const result = await context.auth.api.verifyApiKey({ body: { key: apiKey } });
    if (!result.valid || !result.key) {
      throw new ORPCError("UNAUTHORIZED", { message: "Invalid or expired API key." });
    }
    return principalFromApiKey(context.db, {
      userId: result.key.referenceId,
      name: result.key.name,
      metadata: result.key.metadata,
    });
  }
  const session = await context.auth.api.getSession({ headers: context.headers });
  if (!session) throw new ORPCError("UNAUTHORIZED", { message: "Sign in to continue." });
  return principalFromSession(context.db, session.session);
}

/** Any signed-in caller (session cookie or API key). AI callers also need AI access switched on. */
export const authedProcedure = publicProcedure.use(async ({ context, next }) => {
  const principal = await resolvePrincipal(context);
  if (principal.via !== "session") {
    const settings = await workspacePolicy(context.db, principal);
    if (!aiAccessAllowed(principal, settings, false)) {
      throw new ORPCError("FORBIDDEN", {
        message:
          "AI and API access is turned off for this workspace. A workspace owner or admin can turn it on in Octavo under Settings > Integrations.",
      });
    }
  }
  return next({ context: { principal } });
});

/** Mutations: API keys and OAuth clients additionally need the write scope and AI writes enabled. */
export const writeProcedure = authedProcedure.use(async ({ context, next }) => {
  const { principal } = context;
  if (principal.via !== "session") {
    const settings = await workspacePolicy(context.db, principal);
    if (!aiAccessAllowed(principal, settings, true)) {
      throw new ORPCError("FORBIDDEN", {
        message: "Writing through the API is not allowed for this credential.",
      });
    }
  }
  return next();
});

/**
 * Page writes, which may target the shared wiki or the caller's private notes. API keys need either wiki
 * write access or the `notes` scope here; core then checks the switches for the space actually written to.
 */
export const contentWriteProcedure = authedProcedure.use(async ({ context, next }) => {
  const { principal } = context;
  if (principal.via !== "session") {
    const settings = await workspacePolicy(context.db, principal);
    if (!aiAccessAllowed(principal, settings, true) && !hasScope(principal, "notes")) {
      throw new ORPCError("FORBIDDEN", {
        message: "Writing through the API is not allowed for this credential.",
      });
    }
  }
  return next();
});

/** Browser sessions only: personal settings are never changed by API keys or AI clients. */
export const sessionProcedure = authedProcedure.use(async ({ context, next }) => {
  if (context.principal.via !== "session") {
    throw new ORPCError("FORBIDDEN", { message: "Change this in Octavo in your browser." });
  }
  return next();
});

/** Workspace owners and admins in a browser session. */
export const adminProcedure = authedProcedure.use(async ({ context, next }) => {
  if (!canManageWorkspace(context.principal)) {
    throw new ORPCError("FORBIDDEN", { message: "Only workspace admins can do this." });
  }
  return next();
});
