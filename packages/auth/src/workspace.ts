import type { Database } from "@octavo/db";
import { invitation, member, organization, user, workspaceSettings } from "@octavo/db/schema";
import { env } from "@octavo/env";
import { asLocale, DEFAULT_LOCALE } from "@octavo/i18n/locale";
import { m } from "@octavo/i18n/messages";
import { createId } from "@paralleldrive/cuid2";
import { and, asc, count, eq, gt } from "drizzle-orm";
import type { WorkspaceRole } from "./permissions.ts";

/**
 * Who may create an account:
 * - AUTH_ALLOW_SIGNUP=true: anyone; false: invited addresses only.
 * - unset (self-hosted default): the very first user, then invitations only.
 */
export async function maySignUp(
  db: Database,
  email: string,
  allowSignup: boolean | undefined = env.AUTH_ALLOW_SIGNUP,
): Promise<boolean> {
  if (allowSignup === true) return true;
  if (await hasPendingInvitation(db, email)) return true;
  if (allowSignup === false) return false;
  return isFirstUser(db);
}

async function isFirstUser(db: Database): Promise<boolean> {
  const [row] = await db.select({ n: count() }).from(user);
  return (row?.n ?? 0) === 0;
}

export type SignupPolicy = "open" | "first-user" | "invite-only";

/** What the sign-up screen offers right now to someone without an invitation. */
export async function signupPolicy(
  db: Database,
  allowSignup: boolean | undefined = env.AUTH_ALLOW_SIGNUP,
): Promise<SignupPolicy> {
  if (allowSignup === true) return "open";
  if (allowSignup === false) return "invite-only";
  return (await isFirstUser(db)) ? "first-user" : "invite-only";
}

export async function hasPendingInvitation(db: Database, email: string): Promise<boolean> {
  const rows = await db
    .select({ id: invitation.id })
    .from(invitation)
    .where(
      and(
        eq(invitation.email, email.toLowerCase()),
        eq(invitation.status, "pending"),
        gt(invitation.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export const ONBOARDING_KEY = "onboarding";

/** True while a freshly provisioned workspace still waits for its owner to name it. */
export function onboardingPending(metadata: string | null | undefined): boolean {
  if (!metadata) return false;
  try {
    return (JSON.parse(metadata) as Record<string, unknown>)[ONBOARDING_KEY] === "pending";
  } catch {
    return false;
  }
}

export function slugify(value: string): string {
  return (
    value
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "workspace"
  );
}

export async function createWorkspace(
  db: Database,
  input: { name: string; ownerId: string; slug?: string; onboarding?: boolean },
): Promise<string> {
  const id = createId();
  const slug = `${slugify(input.slug ?? input.name)}-${id.slice(0, 6)}`;
  await db.insert(organization).values({
    id,
    name: input.name,
    slug,
    createdAt: new Date(),
    // The owner names the workspace on /onboarding; until then it carries a generated name.
    metadata: input.onboarding ? JSON.stringify({ [ONBOARDING_KEY]: "pending" }) : null,
  });
  await db.insert(member).values({
    id: createId(),
    organizationId: id,
    userId: input.ownerId,
    role: "owner" satisfies WorkspaceRole,
    createdAt: new Date(),
  });
  await db.insert(workspaceSettings).values({ organizationId: id }).onConflictDoNothing();
  return id;
}

/**
 * Gives a freshly created user a workspace unless an invitation will place them.
 * Self-hosted: everyone shares the first workspace (the first user owns it).
 * Cloud: every self-service signup gets a workspace of its own.
 */
export async function provisionWorkspaceFor(
  db: Database,
  newUser: { id: string; name: string; email: string; locale?: unknown },
) {
  if (await hasPendingInvitation(db, newUser.email)) return;
  if (env.DEPLOYMENT_MODE === "self-hosted") {
    const [existing] = await db
      .select({ id: organization.id })
      .from(organization)
      .orderBy(asc(organization.createdAt))
      .limit(1);
    if (existing) {
      await db.insert(member).values({
        id: createId(),
        organizationId: existing.id,
        userId: newUser.id,
        role: "viewer" satisfies WorkspaceRole,
        createdAt: new Date(),
      });
      return;
    }
  }
  const firstName = newUser.name.split(/\s+/)[0];
  // A placeholder until the owner names the workspace on /onboarding, in the language they signed up in.
  const locale = asLocale(newUser.locale) ?? DEFAULT_LOCALE;
  const name = firstName
    ? m.workspace_default_name({ firstName }, { locale })
    : m.workspace_default_name_unnamed({}, { locale });
  await createWorkspace(db, { name, ownerId: newUser.id, onboarding: true });
}

export async function firstMembership(db: Database, userId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ organizationId: member.organizationId })
    .from(member)
    .where(eq(member.userId, userId))
    .orderBy(asc(member.createdAt))
    .limit(1);
  return row?.organizationId;
}
