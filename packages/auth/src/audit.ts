import type { Database } from "@octavo/db";
import { auditLog, member, user } from "@octavo/db/schema";
import { asc, eq } from "drizzle-orm";
import { isAPIError } from "better-auth/api";

/**
 * Audit rows for what happens inside Better Auth: sign-ins, 2FA, passwords, sessions, passkeys,
 * members and invitations. Rows go to the workspace the event belongs to (the session's active
 * workspace, or the actor's first one for sign-ins).
 */

type Actor = { id: string; name: string };
type Target = { type: string; id: string; label?: string | null };

export type HookContext = {
  path?: string;
  body?: unknown;
  query?: unknown;
  params?: unknown;
  request?: Request;
  headers?: Headers;
  context: {
    returned?: unknown;
    session?: { user: { id: string; name: string; email: string }; session: Record<string, unknown> } | null;
    newSession?: {
      user: { id: string; name: string; email: string };
      session: Record<string, unknown>;
    } | null;
  };
};

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

function requestMeta(ctx: HookContext) {
  const headers = ctx.request?.headers ?? ctx.headers;
  return {
    ip: headers?.get("x-octavo-client-ip") ?? null,
    userAgent: headers?.get("user-agent") ?? null,
  };
}

async function workspaceOf(db: Database, userId: string): Promise<string | null> {
  const [row] = await db
    .select({ organizationId: member.organizationId })
    .from(member)
    .where(eq(member.userId, userId))
    .orderBy(asc(member.createdAt))
    .limit(1);
  return row?.organizationId ?? null;
}

async function insert(
  db: Database,
  ctx: HookContext,
  entry: {
    organizationId: string | null;
    actor: Actor | null;
    action: string;
    target?: Target;
    metadata?: Record<string, unknown>;
  },
) {
  if (!entry.organizationId) return;
  const meta = requestMeta(ctx);
  await db.insert(auditLog).values({
    organizationId: entry.organizationId,
    actorType: entry.actor ? "user" : "system",
    actorId: entry.actor?.id ?? null,
    actorLabel: entry.actor?.name ?? "System",
    action: entry.action,
    targetType: entry.target?.type ?? null,
    targetId: entry.target?.id ?? null,
    targetLabel: entry.target?.label ?? null,
    metadata: entry.metadata ?? {},
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
}

/** How a session came to be, from the endpoint that created it. */
export function signInMethod(path: string): string | null {
  if (path === "/sign-in/email") return "password";
  if (path.startsWith("/passkey/verify-authentication")) return "passkey";
  if (path.startsWith("/two-factor/verify-totp")) return "password + authenticator app";
  if (path.startsWith("/two-factor/verify-backup-code")) return "password + backup code";
  if (path.startsWith("/sso/callback") || path.startsWith("/sso/saml2/sp/acs")) return "single sign-on";
  if (path.startsWith("/callback/")) return "Microsoft";
  if (path === "/sign-up/email") return "new account";
  return null;
}

// Failed password sign-ins per email; one audit row per burst of five within 15 minutes.
const FAILED_WINDOW_MS = 15 * 60_000;
const FAILED_THRESHOLD = 5;
const failures = new Map<string, { count: number; first: number; reported: boolean }>();

export function noteFailedSignIn(email: string, now = Date.now()): boolean {
  for (const [key, entry] of failures) if (now - entry.first > FAILED_WINDOW_MS) failures.delete(key);
  const entry = failures.get(email) ?? { count: 0, first: now, reported: false };
  entry.count += 1;
  failures.set(email, entry);
  if (entry.count >= FAILED_THRESHOLD && !entry.reported) {
    entry.reported = true;
    return true;
  }
  return false;
}

// Role before an update, read by the before-hook so the after-hook can say "from → to".
const previousRoles = new Map<string, string>();

export async function rememberPreviousRole(db: Database, memberId: string) {
  const [row] = await db.select({ role: member.role }).from(member).where(eq(member.id, memberId)).limit(1);
  if (row) previousRoles.set(memberId, row.role);
}

async function userLabel(db: Database, userId: string): Promise<string | null> {
  const [row] = await db.select({ name: user.name, email: user.email }).from(user).where(eq(user.id, userId));
  return row ? `${row.name} (${row.email})` : null;
}

export async function auditAuthEvent(db: Database, ctx: HookContext): Promise<void> {
  const path = ctx.path ?? "";
  const returned = ctx.context.returned;
  const body = record(ctx.body);

  if (isAPIError(returned)) {
    if (path === "/sign-in/email" && typeof body.email === "string") {
      const email = body.email.toLowerCase();
      if (!noteFailedSignIn(email)) return;
      const [row] = await db.select({ id: user.id, name: user.name }).from(user).where(eq(user.email, email));
      if (!row) return;
      await insert(db, ctx, {
        organizationId: await workspaceOf(db, row.id),
        actor: null,
        action: "auth.sign_in_failed_burst",
        target: { type: "user", id: row.id, label: email },
        metadata: { attempts: FAILED_THRESHOLD, windowMinutes: FAILED_WINDOW_MS / 60_000 },
      });
    }
    return;
  }

  const fresh = ctx.context.newSession;
  const method = signInMethod(path);
  if (fresh && method) {
    const organizationId = text(fresh.session.activeOrganizationId) ?? (await workspaceOf(db, fresh.user.id));
    await insert(db, ctx, {
      organizationId,
      actor: fresh.user,
      action: path === "/sign-up/email" ? "auth.sign_up" : "auth.sign_in",
      target: { type: "user", id: fresh.user.id, label: fresh.user.email },
      metadata: {
        method,
        ...(path.startsWith("/sso/") ? { provider: text(record(ctx.params).providerId) } : {}),
      },
    });
    return;
  }

  const session = ctx.context.session;
  if (!session) return;
  const actor = session.user;
  const organizationId = text(session.session.activeOrganizationId) ?? (await workspaceOf(db, actor.id));
  const self = { type: "user", id: actor.id, label: actor.email };
  const out = record(returned);

  switch (path) {
    case "/organization/update":
      return insert(db, ctx, {
        organizationId: text(out.id) ?? organizationId,
        actor,
        action: "workspace.update",
        target: { type: "workspace", id: text(out.id) ?? "", label: text(out.name) ?? null },
        metadata: { name: out.name, slug: out.slug },
      });
    case "/change-password":
      return insert(db, ctx, { organizationId, actor, action: "security.password_change", target: self });
    case "/two-factor/disable":
      return insert(db, ctx, { organizationId, actor, action: "security.two_factor_disable", target: self });
    case "/two-factor/generate-backup-codes":
      return insert(db, ctx, {
        organizationId,
        actor,
        action: "security.backup_codes_regenerate",
        target: self,
      });
    case "/revoke-session":
    case "/revoke-other-sessions":
    case "/revoke-sessions":
      return insert(db, ctx, {
        organizationId,
        actor,
        action: "security.session_revoke",
        target: self,
        metadata: {
          scope: path === "/revoke-session" ? "one" : path === "/revoke-other-sessions" ? "others" : "all",
        },
      });
    case "/passkey/verify-registration":
      return insert(db, ctx, {
        organizationId,
        actor,
        action: "security.passkey_add",
        target: { type: "passkey", id: text(out.id) ?? "", label: text(out.name) ?? null },
      });
    case "/passkey/delete-passkey":
      return insert(db, ctx, {
        organizationId,
        actor,
        action: "security.passkey_remove",
        target: { type: "passkey", id: text(body.id) ?? "" },
      });
    case "/organization/invite-member":
      return insert(db, ctx, {
        organizationId: text(out.organizationId) ?? organizationId,
        actor,
        action: body.resend ? "member.invite_resend" : "member.invite",
        target: { type: "invitation", id: text(out.id) ?? "", label: text(out.email) ?? null },
        metadata: { role: out.role },
      });
    case "/organization/cancel-invitation": {
      const invitation = record(out);
      return insert(db, ctx, {
        organizationId: text(invitation.organizationId) ?? organizationId,
        actor,
        action: "member.invite_cancel",
        target: { type: "invitation", id: text(invitation.id) ?? "", label: text(invitation.email) ?? null },
      });
    }
    case "/organization/accept-invitation": {
      const accepted = record(out.member);
      return insert(db, ctx, {
        organizationId: text(accepted.organizationId) ?? organizationId,
        actor,
        action: "member.join",
        target: self,
        metadata: { role: accepted.role },
      });
    }
    case "/organization/update-member-role": {
      // Better Auth returns the member itself here (older versions wrapped it in { member }).
      const updated = record(out.member ?? out);
      const memberId = text(updated.id) ?? "";
      const from = previousRoles.get(memberId);
      previousRoles.delete(memberId);
      const userId = text(updated.userId) ?? "";
      return insert(db, ctx, {
        organizationId: text(updated.organizationId) ?? organizationId,
        actor,
        action: "member.role_change",
        target: { type: "user", id: userId, label: await userLabel(db, userId) },
        metadata: { from: from ?? null, to: updated.role },
      });
    }
    case "/organization/remove-member": {
      const removed = record(out.member ?? out);
      const userId = text(removed.userId) ?? "";
      return insert(db, ctx, {
        organizationId: text(removed.organizationId) ?? organizationId,
        actor,
        action: "member.remove",
        target: { type: "user", id: userId, label: await userLabel(db, userId) },
        metadata: { role: removed.role },
      });
    }
  }
}

/** Records 2FA being switched on (the first TOTP code was verified while it was off). */
export async function auditTwoFactorEnabled(db: Database, ctx: HookContext, userId: string): Promise<void> {
  const [row] = await db.select({ name: user.name, email: user.email }).from(user).where(eq(user.id, userId));
  if (!row) return;
  await insert(db, ctx, {
    organizationId: await workspaceOf(db, userId),
    actor: { id: userId, name: row.name },
    action: "security.two_factor_enable",
    target: { type: "user", id: userId, label: row.email },
  });
}
