import { m } from "@octavo/i18n/messages";

/**
 * Plain-word labels for audit actions, as message functions: a label is resolved when it is shown.
 * Unknown actions fall back to a readable form of the dotted name.
 */
const LABELS: Record<string, () => string> = {
  "auth.sign_in": m.audit_action_auth_sign_in,
  "auth.sign_up": m.audit_action_auth_sign_up,
  "auth.sign_in_failed_burst": m.audit_action_auth_sign_in_failed_burst,
  "security.password_change": m.audit_action_security_password_change,
  "security.password_reset": m.audit_action_security_password_reset,
  "security.two_factor_enable": m.audit_action_security_two_factor_enable,
  "security.two_factor_disable": m.audit_action_security_two_factor_disable,
  "security.backup_codes_regenerate": m.audit_action_security_backup_codes_regenerate,
  "security.passkey_add": m.audit_action_security_passkey_add,
  "security.passkey_remove": m.audit_action_security_passkey_remove,
  "security.session_revoke": m.audit_action_security_session_revoke,
  "member.invite": m.audit_action_member_invite,
  "member.invite_resend": m.audit_action_member_invite_resend,
  "member.invite_cancel": m.audit_action_member_invite_cancel,
  "member.join": m.audit_action_member_join,
  "member.role_change": m.audit_action_member_role_change,
  "member.remove": m.audit_action_member_remove,
  "group.create": m.audit_action_group_create,
  "group.update": m.audit_action_group_update,
  "group.delete": m.audit_action_group_delete,
  "group.member_add": m.audit_action_group_member_add,
  "group.member_remove": m.audit_action_group_member_remove,
  "sso.provider_create": m.audit_action_sso_provider_create,
  "sso.provider_update": m.audit_action_sso_provider_update,
  "sso.provider_delete": m.audit_action_sso_provider_delete,
  "sso.domain_verify": m.audit_action_sso_domain_verify,
  "workspace.update": m.audit_action_workspace_update,
  "workspace.create": m.audit_action_workspace_create,
  "workspace.logo_update": m.audit_action_workspace_logo_update,
  "workspace.logo_remove": m.audit_action_workspace_logo_remove,
  "settings.ai_memory_personal": m.audit_action_settings_ai_memory_personal,
  "audit.export": m.audit_action_audit_export,
  "search.reindex": m.audit_action_search_reindex,
  "api_key.create": m.audit_action_api_key_create,
  "api_key.update": m.audit_action_api_key_update,
  "api_key.revoke": m.audit_action_api_key_revoke,
  "oauth.revoke": m.audit_action_oauth_revoke,
  "oauth.spaces_set": m.audit_action_oauth_spaces_set,
  "webhook.create": m.audit_action_webhook_create,
  "webhook.update": m.audit_action_webhook_update,
  "webhook.rotate_secret": m.audit_action_webhook_rotate_secret,
  "webhook.delete": m.audit_action_webhook_delete,
  "page.create": m.audit_action_page_create,
  "page.duplicate": m.audit_action_page_duplicate,
  "template.create": m.audit_action_template_create,
  "template.rename": m.audit_action_template_rename,
  "template.delete": m.audit_action_template_delete,
  "read_request.create": m.audit_action_read_request_create,
  "read_request.update": m.audit_action_read_request_update,
  "read_request.renew": m.audit_action_read_request_renew,
  "read_request.remind": m.audit_action_read_request_remind,
  "read_request.confirm": m.audit_action_read_request_confirm,
  "read_request.remove": m.audit_action_read_request_remove,
  "page.update": m.audit_action_page_update,
  "page.publish": m.audit_action_page_publish,
  "page.publish_note": m.audit_action_page_publish_note,
  "page.move": m.audit_action_page_move,
  "page.trash": m.audit_action_page_trash,
  "page.restore": m.audit_action_page_restore,
  "page.restore_version": m.audit_action_page_restore_version,
  "page.delete": m.audit_action_page_delete,
  "page.html": m.audit_action_page_html,
  "page.restrictions_set": m.audit_action_page_restrictions_set,
  "page.share_create": m.audit_action_page_share_create,
  "page.share_update": m.audit_action_page_share_update,
  "page.share_renew": m.audit_action_page_share_renew,
  "page.share_remove": m.audit_action_page_share_remove,
  "space.create": m.audit_action_space_create,
  "space.update": m.audit_action_space_update,
  "space.archive": m.audit_action_space_archive,
  "space.export": m.audit_action_space_export,
  "space.access_update": m.audit_action_space_access_update,
  "space.grant_set": m.audit_action_space_grant_set,
  "space.grant_remove": m.audit_action_space_grant_remove,
  "space.visibility_change": m.audit_action_space_visibility_change,
  "space.member_set": m.audit_action_space_member_set,
  "space.member_remove": m.audit_action_space_member_remove,
  "comment.create": m.audit_action_comment_create,
  "comment.update": m.audit_action_comment_update,
  "comment.delete": m.audit_action_comment_delete,
  "comment.resolve": m.audit_action_comment_resolve,
  "comment.reopen": m.audit_action_comment_reopen,
  "file.upload": m.audit_action_file_upload,
  "task.complete": m.tasks_audit_complete,
  "task.reopen": m.tasks_audit_reopen,
  "ai.search": m.audit_action_ai_search,
  "ai.fetch": m.audit_action_ai_fetch,
  "ai.list_spaces": m.audit_action_ai_list_spaces,
  "ai.list_pages": m.audit_action_ai_list_pages,
  "ai.page_create": m.audit_action_ai_page_create,
  "ai.page_update": m.audit_action_ai_page_update,
  "ai.recent_changes": m.audit_action_ai_recent_changes,
  "ai.list_tasks": m.tasks_audit_ai_list,
  "ai.complete_task": m.tasks_audit_ai_complete,
  "ai.recall": m.audit_action_ai_recall,
  "ai.remember": m.audit_action_ai_remember,
  "ai.forget": m.audit_action_ai_forget,
  "ai.company_context": m.audit_action_ai_company_context,
  "ai.use_skill": m.audit_action_ai_use_skill,
  "ai.report_gap": m.audit_action_ai_report_gap,
  "company_profile.update": m.audit_action_company_profile_update,
  "skill.set": m.audit_action_skill_set,
  "skill.remove": m.audit_action_skill_remove,
  "page.verify": m.audit_action_page_verify,
  "page.unverify": m.audit_action_page_unverify,
  "gap.decide": m.audit_action_gap_decide,
  "proposal.create": m.audit_action_proposal_create,
  "proposal.approve": m.audit_action_proposal_approve,
  "proposal.reject": m.audit_action_proposal_reject,
};

export function actionLabel(action: string): string {
  const known = LABELS[action];
  if (known) return known();
  const [, rest = action] = action.split(".", 2);
  const words = rest.replace(/[_.]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : action;
}

export const ACTOR_LABELS = {
  user: m.audit_actor_user,
  api_key: m.audit_actor_api_key,
  oauth_client: m.audit_actor_oauth_client,
  system: m.audit_actor_system,
} as const;

export type ActorType = keyof typeof ACTOR_LABELS;

export const GROUP_LABELS = {
  sign_in: m.audit_group_sign_in,
  security: m.audit_group_security,
  members: m.audit_group_members,
  sso: m.common_sso,
  content: m.audit_group_content,
  ai: m.audit_group_ai,
  api: m.audit_group_api,
  workspace: m.audit_group_workspace,
} as const;

export type AuditGroup = keyof typeof GROUP_LABELS;

// Metadata holds the stored identifiers; unknown ones are shown as they are.
const ROLES: Record<string, () => string> = {
  owner: m.common_role_owner,
  admin: m.common_role_admin,
  editor: m.common_role_editor,
  viewer: m.common_role_viewer,
};
const LEVELS: Record<string, () => string> = {
  read: m.access_level_read,
  comment: m.access_level_comment,
  edit: m.access_level_edit,
  manage: m.access_level_manage,
};
// Keyed by the text `signInMethod` in packages/auth/src/audit.ts writes.
const SIGN_IN_METHODS: Record<string, () => string> = {
  password: m.audit_summary_sign_in_password,
  passkey: m.audit_summary_sign_in_passkey,
  "password + authenticator app": m.audit_summary_sign_in_totp,
  "password + backup code": m.audit_summary_sign_in_backup_code,
  "single sign-on": m.audit_summary_sign_in_sso,
  Microsoft: m.audit_summary_sign_in_microsoft,
  "new account": m.audit_summary_sign_in_new_account,
};
const SESSION_SCOPES: Record<string, () => string> = {
  one: m.audit_summary_sessions_one,
  others: m.audit_summary_sessions_others,
  all: m.audit_summary_sessions_all,
};
const named = (names: Record<string, () => string>, value: string) => names[value]?.() ?? value;

/** One-line context from metadata, for the row (the drawer shows everything). */
export function metadataSummary(action: string, metadata: Record<string, unknown>): string | null {
  const s = (key: string) => (typeof metadata[key] === "string" ? (metadata[key] as string) : null);
  const to = s("to");
  const role = s("role");
  const level = s("level");
  const method = s("method");
  const scope = s("scope");
  if (action === "member.role_change" && to) {
    const from = s("from");
    return m.audit_summary_role_change({ from: from ? named(ROLES, from) : "?", to: named(ROLES, to) });
  }
  if (action === "member.invite" && role) return m.audit_summary_invite({ role: named(ROLES, role) });
  if (action === "space.grant_set" && level)
    return m.audit_summary_grant({
      subject: s("subjectType") === "group" ? "group" : "person",
      level: named(LEVELS, level),
    });
  if (action === "auth.sign_in" && method)
    return SIGN_IN_METHODS[method]?.() ?? m.audit_summary_sign_in_other({ method });
  if (action === "auth.sign_in_failed_burst" && typeof metadata.attempts === "number")
    return m.audit_summary_failed_burst({
      attempts: metadata.attempts,
      minutes: typeof metadata.windowMinutes === "number" ? metadata.windowMinutes : 15,
    });
  if (action === "security.session_revoke" && scope) return SESSION_SCOPES[scope]?.() ?? null;
  return null;
}
