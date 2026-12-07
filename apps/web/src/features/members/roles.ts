import type { WorkspaceRole } from "@octavo/auth/permissions";
import { m } from "@octavo/i18n/messages";

// Message functions, not strings: a label is resolved when it is rendered, in the reader's language.
export const ROLE_LABELS: Record<WorkspaceRole, () => string> = {
  owner: m.common_role_owner,
  admin: m.common_role_admin,
  editor: m.common_role_editor,
  viewer: m.common_role_viewer,
};

export const ROLE_DESCRIPTIONS: Record<WorkspaceRole, () => string> = {
  owner: m.members_role_description_owner,
  admin: m.members_role_description_admin,
  editor: m.members_role_description_editor,
  viewer: m.members_role_description_viewer,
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
