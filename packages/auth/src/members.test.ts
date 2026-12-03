import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { auditLog, invitation, member, user } from "@octavo/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { WorkspaceRole } from "./permissions.ts";
import { createAuth } from "./server.ts";
import { hasPendingInvitation, maySignUp, signupPolicy } from "./workspace.ts";

/**
 * Member management through the real Better Auth instance and an in-memory database:
 * who may invite, change roles and remove whom, plus the sign-up policy around invitations.
 */

const PASSWORD = "correct-horse-battery";
let handle: DatabaseHandle;
let auth: ReturnType<typeof createAuth>;
let orgId: string;
const headersOf: Partial<Record<WorkspaceRole, Headers>> = {};
const memberIdOf: Partial<Record<WorkspaceRole, string>> = {};

async function signIn(email: string): Promise<Headers> {
  const { headers } = await auth.api.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  const cookie = headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return new Headers({ cookie });
}

const as = (role: WorkspaceRole) => headersOf[role] as Headers;

async function addMember(role: WorkspaceRole): Promise<void> {
  const email = `${role}@fernhill.example`;
  const invite = await auth.api.createInvitation({
    headers: as("owner"),
    body: { email, role, organizationId: orgId },
  });
  await auth.api.signUpEmail({ body: { email, password: PASSWORD, name: `The ${role}` } });
  const headers = await signIn(email);
  await auth.api.acceptInvitation({ headers, body: { invitationId: invite.id } });
  headersOf[role] = headers;
  const [row] = await handle.db
    .select({ id: member.id })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(user.email, email));
  memberIdOf[role] = row?.id;
}

/** Resolves to "ok" or the HTTP status of the APIError. */
async function outcome(work: () => Promise<unknown>): Promise<"ok" | number> {
  try {
    await work();
    return "ok";
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    if (typeof status === "number") return status;
    throw error;
  }
}

beforeAll(async () => {
  handle = createDatabase("pglite://memory");
  await runMigrations(handle);
  auth = createAuth(handle.db);

  // Sign-up policy before anyone exists: self-hosted default lets exactly the first user in.
  expect(await signupPolicy(handle.db, undefined)).toBe("first-user");
  await auth.api.signUpEmail({
    body: { email: "owner@fernhill.example", password: PASSWORD, name: "The owner" },
  });
  headersOf.owner = await signIn("owner@fernhill.example");
  const [ownerRow] = await handle.db.select({ id: member.id, org: member.organizationId }).from(member);
  orgId = ownerRow?.org as string;
  memberIdOf.owner = ownerRow?.id;

  for (const role of ["admin", "editor", "viewer"] as const) await addMember(role);
}, 60_000);

afterAll(async () => {
  await handle?.close();
});

describe("sign-up policy", () => {
  it("is invite-only once the first account exists (unset AUTH_ALLOW_SIGNUP)", async () => {
    expect(await signupPolicy(handle.db, undefined)).toBe("invite-only");
    expect(await maySignUp(handle.db, "stranger@fernhill.example", undefined)).toBe(false);
  });

  it("follows AUTH_ALLOW_SIGNUP when it is set", async () => {
    expect(await signupPolicy(handle.db, true)).toBe("open");
    expect(await maySignUp(handle.db, "stranger@fernhill.example", true)).toBe(true);
    expect(await signupPolicy(handle.db, false)).toBe("invite-only");
  });

  it("admits an invited address even when sign-up is closed", async () => {
    await auth.api.createInvitation({
      headers: as("owner"),
      body: { email: "Guest@Fernhill.example", role: "viewer", organizationId: orgId },
    });
    expect(await hasPendingInvitation(handle.db, "guest@fernhill.example")).toBe(true);
    expect(await maySignUp(handle.db, "guest@fernhill.example", false)).toBe(true);
    expect(await maySignUp(handle.db, "other@fernhill.example", false)).toBe(false);
  });

  it("refuses sign-up through the API for someone without an invitation", async () => {
    expect(
      await outcome(() =>
        auth.api.signUpEmail({
          body: { email: "nobody@fernhill.example", password: PASSWORD, name: "Nobody" },
        }),
      ),
    ).toBe(403);
  });

  it("rejects passwords shorter than 10 characters", async () => {
    expect(
      await outcome(() =>
        auth.api.signUpEmail({
          body: { email: "guest@fernhill.example", password: "short-pw", name: "Guest" },
        }),
      ),
    ).toBe(400);
  });
});

describe("inviting", () => {
  // actor, invited role, allowed?
  const matrix: Array<[WorkspaceRole, WorkspaceRole, boolean]> = [
    ["owner", "owner", true],
    ["owner", "admin", true],
    ["owner", "viewer", true],
    ["admin", "owner", false],
    ["admin", "admin", true],
    ["admin", "editor", true],
    ["admin", "viewer", true],
    ["editor", "viewer", false],
    ["editor", "editor", false],
    ["viewer", "viewer", false],
  ];
  it.each(matrix)("%s inviting a new %s → allowed: %s", async (actor, role, allowed) => {
    const email = `inv-${actor}-${role}@fernhill.example`;
    const result = await outcome(() =>
      auth.api.createInvitation({ headers: as(actor), body: { email, role, organizationId: orgId } }),
    );
    if (allowed) expect(result).toBe("ok");
    else expect(result).toBe(403);
  });

  it("rejects roles outside the four workspace roles", async () => {
    const result = await outcome(() =>
      auth.api.createInvitation({
        headers: as("owner"),
        // "member" is Better Auth's default role name; Octavo does not use it.
        body: { email: "odd@fernhill.example", role: "member" as WorkspaceRole, organizationId: orgId },
      }),
    );
    expect(result).toBe(400);
  });

  it("writes a member.invite audit row", async () => {
    const rows = await handle.db
      .select({ metadata: auditLog.metadata })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, "member.invite"),
          eq(auditLog.targetLabel, "inv-owner-admin@fernhill.example"),
        ),
      );
    expect(rows).toHaveLength(1);
  });
});

describe("changing roles and removing members", () => {
  const change = (actor: WorkspaceRole, target: WorkspaceRole, role: WorkspaceRole) =>
    outcome(() =>
      auth.api.updateMemberRole({
        headers: as(actor),
        body: { memberId: memberIdOf[target] as string, role, organizationId: orgId },
      }),
    );

  it("editors and viewers cannot change anyone's role", async () => {
    expect(await change("editor", "viewer", "editor")).toBe(403);
    expect(await change("viewer", "editor", "viewer")).toBe(403);
  });

  it("admins cannot touch the owner or make owners", async () => {
    expect(await change("admin", "owner", "viewer")).toBe(403);
    expect(await change("admin", "viewer", "owner")).toBe(403);
  });

  it("admins can promote and demote below owner, and the change is audited with from/to", async () => {
    expect(await change("admin", "viewer", "editor")).toBe("ok");
    const [row] = await handle.db
      .select({ metadata: auditLog.metadata })
      .from(auditLog)
      .where(eq(auditLog.action, "member.role_change"));
    expect(row?.metadata).toMatchObject({ from: "viewer", to: "editor" });
    expect(await change("admin", "viewer", "viewer")).toBe("ok");
  });

  it("the only owner cannot demote themself", async () => {
    expect(await change("owner", "owner", "admin")).not.toBe("ok");
    const [owner] = await handle.db
      .select({ role: member.role })
      .from(member)
      .where(eq(member.id, memberIdOf.owner as string));
    expect(owner?.role).toBe("owner");
  });

  it("rejects an unknown role on update", async () => {
    expect(await change("owner", "viewer", "member" as WorkspaceRole)).toBe(400);
  });

  it("admins cannot remove the owner; editors cannot remove anyone", async () => {
    const remove = (actor: WorkspaceRole, target: WorkspaceRole) =>
      outcome(() =>
        auth.api.removeMember({
          headers: as(actor),
          body: { memberIdOrEmail: memberIdOf[target] as string, organizationId: orgId },
        }),
      );
    // Refused either way: Better Auth answers 400 here because the target is the only owner.
    expect(await remove("admin", "owner")).not.toBe("ok");
    // Better Auth answers 401 for "not allowed to delete this member".
    expect([401, 403]).toContain(await remove("editor", "viewer"));
    expect(await remove("owner", "owner")).not.toBe("ok");
    expect(await remove("admin", "viewer")).toBe("ok");
    const audit = await handle.db.select().from(auditLog).where(eq(auditLog.action, "member.remove"));
    expect(audit).toHaveLength(1);
  });

  it("a cancelled invitation no longer admits sign-up", async () => {
    const [pending] = await handle.db
      .select({ id: invitation.id })
      .from(invitation)
      .where(eq(invitation.email, "guest@fernhill.example"));
    await auth.api.cancelInvitation({ headers: as("owner"), body: { invitationId: pending?.id as string } });
    expect(await maySignUp(handle.db, "guest@fernhill.example", false)).toBe(false);
  });
});
