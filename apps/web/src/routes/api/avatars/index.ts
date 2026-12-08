import {
  AVATAR_MAX_BYTES,
  microsoftAccountId,
  removeUserAvatar,
  removeWorkspaceLogo,
  setUserAvatar,
  setWorkspaceLogo,
  syncMicrosoftPhoto,
} from "@octavo/core/avatars";
import { DomainError } from "@octavo/core/errors";
import { createFileRoute } from "@tanstack/react-router";
import { rateLimit, tooManyRequests } from "#/server/rate-limit.ts";
import { errorResponse, filePrincipal, fileStorage, jsonError } from "../files/-file-http.ts";

const noStore = { "cache-control": "no-store" };

/** Pictures are changed in the app only, never by API keys or AI clients. */
async function sessionPrincipal(request: Request) {
  const found = await filePrincipal(request, true);
  if (found.principal.via !== "session") {
    throw new DomainError(
      "FORBIDDEN",
      "Change this in Octavo in your browser.",
      undefined,
      "api.browser_only",
    );
  }
  return found;
}

const targetOf = (value: unknown) => (value === "me" || value === "workspace" ? value : null);

/** POST /api/avatars (multipart: `file`, `target` = me | workspace) → `{ url }` of the stored picture. */
async function upload({ request }: { request: Request }): Promise<Response> {
  try {
    if (Number(request.headers.get("content-length") ?? 0) > AVATAR_MAX_BYTES + 64 * 1024) {
      const maxMb = Math.floor(AVATAR_MAX_BYTES / 1_048_576);
      return jsonError(413, `Pictures can be at most ${maxMb} MB.`, { reason: "upload.too_large", maxMb });
    }
    const { context, principal } = await sessionPrincipal(request);
    const limited = rateLimit(`avatar:${principal.userId}`, { limit: 20, windowMs: 60_000 });
    if (!limited.allowed) return tooManyRequests(limited);

    const form = await request.formData().catch(() => null);
    const entry = form?.get("file");
    const target = targetOf(form?.get("target"));
    if (!(entry instanceof File) || !target) {
      return jsonError(400, 'Send the multipart fields "file" and "target" (me or workspace).');
    }
    const input = { name: entry.name || "picture", bytes: new Uint8Array(await entry.arrayBuffer()) };
    const url =
      target === "me"
        ? await setUserAvatar(context.db, fileStorage(), principal.userId, input)
        : await setWorkspaceLogo(context.db, fileStorage(), principal, input, context.meta);
    return Response.json({ url }, { status: 201, headers: noStore });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * DELETE /api/avatars?target=me|workspace → `{ url }` of what is shown now: null, or for a person signed in
 * with Microsoft their Microsoft 365 photo, which takes the place of the removed upload.
 */
async function remove({ request }: { request: Request }): Promise<Response> {
  try {
    const { context, principal } = await sessionPrincipal(request);
    const target = targetOf(new URL(request.url).searchParams.get("target"));
    if (!target) return jsonError(400, 'Name the "target": me or workspace.');
    if (target === "workspace") {
      await removeWorkspaceLogo(context.db, fileStorage(), principal, context.meta);
      return Response.json({ url: null }, { headers: noStore });
    }
    await removeUserAvatar(context.db, fileStorage(), principal.userId);
    // The stored Microsoft token may have run out; Better Auth renews it when it holds a refresh token.
    const accountId = await microsoftAccountId(context.db, principal.userId);
    const token = accountId
      ? await context.auth.api
          .getAccessToken({ body: { accountId }, headers: request.headers })
          .then((result) => result.accessToken)
          .catch(() => null)
      : null;
    const synced = await syncMicrosoftPhoto(context.db, fileStorage(), principal.userId, {
      accessToken: token,
    });
    return Response.json({ url: synced?.image ?? null }, { headers: noStore });
  } catch (error) {
    return errorResponse(error);
  }
}

export const Route = createFileRoute("/api/avatars/")({
  server: { handlers: { POST: upload, DELETE: remove } },
});
