import { API_KEY_PREFIX } from "@octavo/auth";
import { aiAccessAllowed, canManageWorkspace } from "@octavo/core/access";
import type { ErrorReason } from "@octavo/core/error-reasons";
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

/**
 * The error `data` of every refusal: the details, plus the stable reason the web app translates by. Details
 * come last: AI denials already carry their own `reason` (which switch is off), which API clients rely on.
 */
export const errorData = (reason: ErrorReason | undefined, details?: Record<string, unknown>) =>
  reason || details ? { ...(reason ? { reason } : {}), ...details } : undefined;

const refused = (
  code: "UNAUTHORIZED" | "FORBIDDEN" | "BAD_REQUEST",
  reason: ErrorReason,
  message: string,
  details?: Record<string, unknown>,
) => new ORPCError(code, { message, data: errorData(reason, details) });

/** Maps domain errors to oRPC errors (and so to HTTP status codes); everything else stays a 500. */
const errorMapping = base.middleware(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error instanceof DomainError) {
      throw new ORPCError(STATUS[error.code], {
        message: error.message,
        data: errorData(error.reason, error.details),
        cause: error,
      });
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
      throw refused("UNAUTHORIZED", "api.key_invalid", "Invalid or expired API key.");
    }
    return principalFromApiKey(context.db, {
      userId: result.key.referenceId,
      name: result.key.name,
      metadata: result.key.metadata,
    });
  }
  const session = await context.auth.api.getSession({ headers: context.headers });
  if (!session) throw refused("UNAUTHORIZED", "access.sign_in_required", "Sign in to continue.");
  return principalFromSession(context.db, session.session);
}

/** Any signed-in caller (session cookie or API key). AI callers also need AI access switched on. */
export const authedProcedure = publicProcedure.use(async ({ context, next }) => {
  const principal = await resolvePrincipal(context);
  if (principal.via !== "session") {
    const settings = await workspacePolicy(context.db, principal);
    if (!aiAccessAllowed(principal, settings, false)) {
      throw refused(
        "FORBIDDEN",
        "api.access_off",
        "AI and API access is turned off for this workspace. A workspace owner or admin can turn it on in Octavo under Settings > Integrations.",
      );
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
      throw refused(
        "FORBIDDEN",
        "api.write_not_allowed",
        "Writing through the API is not allowed for this credential.",
      );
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
      throw refused(
        "FORBIDDEN",
        "api.write_not_allowed",
        "Writing through the API is not allowed for this credential.",
      );
    }
  }
  return next();
});

/** Browser sessions only: personal settings are never changed by API keys or AI clients. */
export const sessionProcedure = authedProcedure.use(async ({ context, next }) => {
  if (context.principal.via !== "session") {
    throw refused("FORBIDDEN", "api.browser_only", "Change this in Octavo in your browser.");
  }
  return next();
});

/** Workspace owners and admins in a browser session. */
export const adminProcedure = authedProcedure.use(async ({ context, next }) => {
  if (!canManageWorkspace(context.principal)) {
    throw refused("FORBIDDEN", "access.admin_only", "Only workspace admins can do this.");
  }
  return next();
});
