// Server-free: imported by both the auth server and the browser auth client.
import { createAccessControl } from "better-auth/plugins/access";
import { adminAc, defaultStatements, ownerAc } from "better-auth/plugins/organization/access";

export const statement = {
  ...defaultStatements,
  workspace: ["manage"],
  space: ["create", "update", "delete"],
  page: ["create", "update", "delete", "publish"],
  comment: ["create", "moderate"],
  auditLog: ["read"],
  apiKey: ["manage"],
  sso: ["manage"],
  integration: ["manage"],
} as const;

export const ac = createAccessControl(statement);

const authoring = {
  space: ["create", "update"],
  page: ["create", "update", "delete", "publish"],
  comment: ["create"],
} as const;

const administration = {
  workspace: ["manage"],
  auditLog: ["read"],
  apiKey: ["manage"],
  sso: ["manage"],
  integration: ["manage"],
} as const;

export const owner = ac.newRole({
  ...ownerAc.statements,
  ...authoring,
  ...administration,
  space: ["create", "update", "delete"],
  comment: ["create", "moderate"],
});

export const admin = ac.newRole({
  ...adminAc.statements,
  ...authoring,
  ...administration,
  space: ["create", "update", "delete"],
  comment: ["create", "moderate"],
});

export const editor = ac.newRole({ ...authoring });

export const viewer = ac.newRole({ comment: ["create"] });

export const roles = { owner, admin, editor, viewer };

export const WORKSPACE_ROLES = ["owner", "admin", "editor", "viewer"] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export function isWorkspaceRole(value: unknown): value is WorkspaceRole {
  return typeof value === "string" && (WORKSPACE_ROLES as readonly string[]).includes(value);
}
