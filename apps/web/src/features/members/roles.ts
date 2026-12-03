import type { WorkspaceRole } from "@octavo/auth/permissions";

export const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "Owner",
  admin: "Admin",
  editor: "Editor",
  viewer: "Viewer",
};

export const ROLE_DESCRIPTIONS: Record<WorkspaceRole, string> = {
  owner: "Everything, including deleting the workspace.",
  admin: "Manages members, sign-on, integrations and audit log.",
  editor: "Creates and edits spaces and pages.",
  viewer: "Reads and comments.",
};

/** Roles the acting member may hand out: only owners make owners (Better Auth enforces the same). */
export function assignableRoles(actor: WorkspaceRole): WorkspaceRole[] {
  if (actor === "owner") return ["owner", "admin", "editor", "viewer"];
  if (actor === "admin") return ["admin", "editor", "viewer"];
  return [];
}

/** Whether `actor` may change or remove a member who has `target` role. */
export function canManageMember(actor: WorkspaceRole, target: WorkspaceRole): boolean {
  if (actor === "owner") return true;
  if (actor === "admin") return target !== "owner";
  return false;
}
