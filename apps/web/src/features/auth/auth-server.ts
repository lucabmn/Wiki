import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";

// Server-only modules are imported inside the handlers so they never reach the client bundle.

export type AuthScreenConfig = {
  entraEnabled: boolean;
  /** open: anyone; first-user: this instance has no account yet; invite-only: invitations only. */
  signup: "open" | "first-user" | "invite-only";
  /** At least one workspace has a single sign-on provider. */
  ssoEnabled: boolean;
  emailVerificationRequired: boolean;
};

export const getAuthScreenConfig = createServerFn({ method: "GET" }).handler(
  async (): Promise<AuthScreenConfig> => {
    const [{ env }, { getServerContext }, { signupPolicy }, { ssoProvider }, { count }] = await Promise.all([
      import("@octavo/env"),
      import("#/server/context.ts"),
      import("@octavo/auth/workspace"),
      import("@octavo/db/schema"),
      import("drizzle-orm"),
    ]);
    const { db } = await getServerContext();
    const [providers] = await db.select({ n: count() }).from(ssoProvider);
    return {
      entraEnabled: env.entraEnabled,
      signup: await signupPolicy(db),
      ssoEnabled: (providers?.n ?? 0) > 0,
      emailVerificationRequired: env.AUTH_REQUIRE_EMAIL_VERIFICATION,
    };
  },
);

export type InvitationInfo =
  | { state: "missing" }
  | {
      state: "pending" | "expired" | "accepted" | "canceled" | "rejected";
      email: string;
      role: string;
      workspaceName: string;
      inviterName: string;
    };

/** Public view of an invitation. Its unguessable id is the capability, as in the emailed link. */
export const getInvitationInfo = createServerFn({ method: "GET" })
  .validator(z.object({ id: z.string().min(1).max(64) }))
  .handler(async ({ data }): Promise<InvitationInfo> => {
    const [{ getServerContext }, { invitation, organization, user }, { eq }] = await Promise.all([
      import("#/server/context.ts"),
      import("@octavo/db/schema"),
      import("drizzle-orm"),
    ]);
    const { db } = await getServerContext();
    const [row] = await db
      .select({
        status: invitation.status,
        email: invitation.email,
        role: invitation.role,
        expiresAt: invitation.expiresAt,
        workspaceName: organization.name,
        inviterName: user.name,
      })
      .from(invitation)
      .innerJoin(organization, eq(organization.id, invitation.organizationId))
      .innerJoin(user, eq(user.id, invitation.inviterId))
      .where(eq(invitation.id, data.id))
      .limit(1);
    if (!row) return { state: "missing" };
    const status = row.status as "pending" | "accepted" | "canceled" | "rejected";
    return {
      state: status === "pending" && row.expiresAt < new Date() ? "expired" : status,
      email: row.email,
      role: row.role ?? "viewer",
      workspaceName: row.workspaceName,
      inviterName: row.inviterName,
    };
  });

export type OnboardingState = { pending: boolean; name: string; slug: string; isOwner: boolean };

/** Whether the signed-in owner still has to name the workspace that sign-up created for them. */
export const getOnboardingState = createServerFn({ method: "GET" }).handler(
  async (): Promise<OnboardingState> => {
    const [{ getServerContext }, { organization, member }, { and, eq }, { onboardingPending }] =
      await Promise.all([
        import("#/server/context.ts"),
        import("@octavo/db/schema"),
        import("drizzle-orm"),
        import("@octavo/auth/workspace"),
      ]);
    const { db, auth } = await getServerContext();
    const session = await auth.api.getSession({ headers: new Headers(getRequestHeaders()) });
    const orgId = session?.session.activeOrganizationId;
    if (!session || !orgId) return { pending: false, name: "", slug: "", isOwner: false };
    const [row] = await db
      .select({
        name: organization.name,
        slug: organization.slug,
        metadata: organization.metadata,
        role: member.role,
      })
      .from(organization)
      .innerJoin(member, and(eq(member.organizationId, organization.id), eq(member.userId, session.user.id)))
      .where(eq(organization.id, orgId))
      .limit(1);
    if (!row) return { pending: false, name: "", slug: "", isOwner: false };
    return {
      pending: row.role === "owner" && onboardingPending(row.metadata),
      name: row.name,
      slug: row.slug,
      isOwner: row.role === "owner",
    };
  },
);
