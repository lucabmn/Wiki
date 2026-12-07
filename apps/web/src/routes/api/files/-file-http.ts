import { errorData, resolvePrincipal } from "@octavo/api/procedures";
import { aiAccessAllowed } from "@octavo/core/access";
import { DomainError } from "@octavo/core/errors";
import { type StorageDriver, storageFromEnv } from "@octavo/core/files/storage";
import { UploadRejected } from "@octavo/core/files/validate";
import type { Principal } from "@octavo/core/principal";
import { getSettings } from "@octavo/core/workspace";
import { env } from "@octavo/env";
import { ORPCError } from "@orpc/server";
import { apiContext } from "#/server/api-context.ts";

let storage: StorageDriver | undefined;
export const fileStorage = () => (storage ??= storageFromEnv(env));

const DOMAIN_STATUS = { UNAUTHORIZED: 401, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409, INVALID: 400 };

/** `data` is the same `{ reason, ...details }` the RPC errors carry: the web app translates by it. */
export const jsonError = (status: number, message: string, data?: unknown) =>
  Response.json(
    { error: status, message, ...(data ? { data } : {}) },
    { status, headers: { "cache-control": "no-store" } },
  );

/** Turns the errors the file handlers can raise into JSON responses with a fitting status. */
export function errorResponse(error: unknown): Response {
  if (error instanceof UploadRejected) return jsonError(error.status, error.message, error.rejection);
  if (error instanceof DomainError) {
    return jsonError(DOMAIN_STATUS[error.code], error.message, errorData(error.reason, error.details));
  }
  if (error instanceof ORPCError) return jsonError(error.status, error.message, error.data);
  console.error("[files]", error);
  return jsonError(500, "Something went wrong. Try again.");
}

/** Session cookie or API key, with the same AI-access gate as the RPC procedures. */
export async function filePrincipal(request: Request, write: boolean) {
  const context = await apiContext(request.headers);
  const principal: Principal = await resolvePrincipal(context);
  if (principal.via !== "session") {
    const settings = await getSettings(context.db, principal.organizationId);
    if (!aiAccessAllowed(principal, settings, write)) {
      throw new DomainError("FORBIDDEN", "AI and API access is not allowed for this credential.");
    }
  }
  return { context, principal };
}
