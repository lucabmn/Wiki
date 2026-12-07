/** Plain-word labels for audit actions. Unknown actions fall back to a readable form of the dotted name. */
const LABELS: Record<string, string> = {
  "auth.sign_in": "Signed in",
  "auth.sign_up": "Created an account",
  "auth.sign_in_failed_burst": "Repeated failed sign-ins",
  "security.password_change": "Changed password",
  "security.password_reset": "Reset password",
  "security.two_factor_enable": "Turned on two-step verification",
  "security.two_factor_disable": "Turned off two-step verification",
  "security.backup_codes_regenerate": "Made new backup codes",
  "security.passkey_add": "Added a passkey",
  "security.passkey_remove": "Removed a passkey",
  "security.session_revoke": "Signed out a session",
  "member.invite": "Invited someone",
  "member.invite_resend": "Resent an invitation",
  "member.invite_cancel": "Cancelled an invitation",
  "member.join": "Joined the workspace",
  "member.role_change": "Changed a member's role",
  "member.remove": "Removed a member",
  "group.create": "Created a group",
  "group.update": "Changed a group",
  "group.delete": "Deleted a group",
  "group.member_add": "Added someone to a group",
  "group.member_remove": "Removed someone from a group",
  "sso.provider_create": "Added a single sign-on provider",
  "sso.provider_update": "Changed a single sign-on provider",
  "sso.provider_delete": "Removed a single sign-on provider",
  "sso.domain_verify": "Verified a single sign-on domain",
  "workspace.update": "Changed workspace settings",
  "settings.ai_memory_personal": "Changed their AI memory setting",
  "audit.export": "Exported the audit log",
  "search.reindex": "Rebuilt the search index",
  "api_key.create": "Created an API key",
  "api_key.update": "Changed an API key",
  "api_key.revoke": "Revoked an API key",
  "oauth.revoke": "Disconnected an AI client",
  "oauth.spaces_set": "Limited an AI client to spaces",
  "webhook.create": "Added a webhook",
  "webhook.update": "Changed a webhook",
  "webhook.rotate_secret": "Replaced a webhook secret",
  "webhook.delete": "Deleted a webhook",
  "page.create": "Created a page",
  "page.update": "Edited a page",
  "page.publish": "Published a page",
  "page.publish_note": "Published a private note",
  "page.move": "Moved a page",
  "page.trash": "Moved a page to trash",
  "page.restore": "Restored a page",
  "page.restore_version": "Restored an earlier version",
  "page.delete": "Deleted a page for good",
  "page.html": "Exported a page",
  "page.restrictions_set": "Changed page restrictions",
  "space.create": "Created a space",
  "space.update": "Changed a space",
  "space.archive": "Archived a space",
  "space.access_update": "Changed who can use a space",
  "space.grant_set": "Gave access to a space",
  "space.grant_remove": "Removed access to a space",
  "space.visibility_change": "Changed who can see a space",
  "space.member_set": "Changed space access",
  "space.member_remove": "Removed someone from a space",
  "comment.create": "Commented",
  "comment.update": "Edited a comment",
  "comment.delete": "Deleted a comment",
  "comment.resolve": "Resolved a comment",
  "comment.reopen": "Reopened a comment",
  "file.upload": "Uploaded a file",
  "ai.search": "AI searched the wiki",
  "ai.fetch": "AI read a page",
  "ai.list_spaces": "AI listed spaces",
  "ai.list_pages": "AI listed pages",
  "ai.page_create": "AI created a page",
  "ai.page_update": "AI edited a page",
  "ai.recent_changes": "AI listed recent changes",
  "ai.recall": "AI recalled from memory",
  "ai.remember": "AI saved a memory",
  "ai.forget": "AI deleted a memory",
  "proposal.create": "AI proposed a change",
  "proposal.approve": "Approved an AI proposal",
  "proposal.reject": "Rejected an AI proposal",
};

export function actionLabel(action: string): string {
  const known = LABELS[action];
  if (known) return known;
  const [, rest = action] = action.split(".", 2);
  const words = rest.replace(/[_.]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : action;
}

export const ACTOR_LABELS = {
  user: "Person",
  api_key: "API key",
  oauth_client: "AI client",
  system: "System",
} as const;

export type ActorType = keyof typeof ACTOR_LABELS;

export const GROUP_LABELS = {
  sign_in: "Sign-ins",
  security: "Account security",
  members: "Members",
  sso: "Single sign-on",
  content: "Pages and spaces",
  ai: "AI access",
  api: "API keys and integrations",
  workspace: "Workspace",
} as const;

export type AuditGroup = keyof typeof GROUP_LABELS;

/** One-line context from metadata, for the row (the drawer shows everything). */
export function metadataSummary(action: string, metadata: Record<string, unknown>): string | null {
  const s = (key: string) => (typeof metadata[key] === "string" ? (metadata[key] as string) : null);
  if (action === "member.role_change" && s("to")) return `${s("from") ?? "?"} → ${s("to")}`;
  if (action === "member.invite" && s("role")) return `as ${s("role")}`;
  if (action === "space.grant_set" && s("level"))
    return `${s("subjectType") === "group" ? "group" : "person"}, ${s("level")}`;
  if (action === "auth.sign_in" && s("method")) return `with ${s("method")}`;
  if (action === "auth.sign_in_failed_burst" && typeof metadata.attempts === "number")
    return `${metadata.attempts} failures in ${typeof metadata.windowMinutes === "number" ? metadata.windowMinutes : 15} minutes`;
  if (action === "security.session_revoke" && s("scope"))
    return (
      { one: "one session", others: "all other sessions", all: "all sessions" }[
        s("scope") as "one" | "others" | "all"
      ] ?? null
    );
  return null;
}
