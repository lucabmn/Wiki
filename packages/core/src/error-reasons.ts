import type { SsoErrorDetails, UrlErrorDetails } from "@octavo/auth/reasons";

/*
 * Why a request was refused, as a stable id (`<area>.<reason>`). The English message of an error stays the
 * API text for REST and MCP clients; the web app shows its own text per reason, in the reader's language
 * (`errors_<area>_<reason>` in @octavo/i18n). No server imports here: the browser bundle reads these types too.
 */

/** What `notFound()` can name. The label is the subject of the English "… not found." */
export const NOT_FOUND_LABELS = {
  api_key: "API key",
  application: "Application",
  comment: "Comment",
  connection: "Connection",
  file: "File",
  gap: "Knowledge gap",
  group: "Group",
  memory: "Memory",
  notice: "Notice",
  page: "Page",
  private_space: "Private space",
  proposal: "Proposal",
  share: "Public link",
  skill: "Skill",
  read_request: "Read confirmation request",
  space: "Space",
  template: "Template",
  version: "Version",
  webhook: "Webhook",
  workspace: "Workspace",
} as const;

export type NotFoundKind = keyof typeof NOT_FOUND_LABELS;

/**
 * Reasons a person can meet in the app, with the values their message interpolates. Every key needs an
 * entry in the web app's reason table (apps/web/src/lib/errors.ts), or type checking fails there.
 */
export type UiErrorDetails = {
  "access.sign_in_required": undefined;
  "access.denied": undefined;
  "access.admin_only": undefined;
  "access.not_a_member": undefined;
  "access.no_workspace": undefined;

  "comment.empty": undefined;
  "comment.too_long": { max: number };
  "comment.parent_elsewhere": undefined;
  "comment.resolve_reply": undefined;
  "comment.not_allowed": undefined;
  "comment.edit_own_only": undefined;
  "comment.delete_own_only": undefined;
  "comment.resolve_not_allowed": undefined;

  "company_ai.text_too_long": { max: number };
  "company_ai.glossary_too_long": { max: number };

  "file.upload_not_allowed": undefined;
  "file.copy_too_much": undefined;

  "gap.question_missing": undefined;

  "group.name_missing": undefined;
  "group.name_too_long": { max: number };
  "group.name_taken": { name: string };
  "group.synced": undefined;
  /** `pages`: restricted pages that would lose their only allowed group. */
  "group.sole_restriction": { name: string; pages: number };
  "group.members_outside": undefined;

  "subject.person_unknown": undefined;
  "subject.group_unknown": undefined;

  "integration.too_many_spaces": { max: number };
  "integration.spaces_not_shared": undefined;
  "integration.key_needs_read": undefined;
  "integration.key_viewer_write": undefined;
  "integration.key_own_only": undefined;
  "integration.others_admin_only": undefined;

  "memory.erase_confirmation": { phrase: string };
  /** `months`: the choices on offer. */
  "memory.retention_cap_invalid": { months: readonly number[] };
  "memory.retention_invalid": { months: readonly number[] };
  "memory.import_too_long": { max: number };
  "memory.import_empty": undefined;
  "memory.import_too_many": { max: number };
  "memory.private_space_only": undefined;

  "page.position_not_sibling": undefined;
  "page.parent_elsewhere": undefined;
  "page.child_not_allowed": undefined;
  "page.move_into_itself": undefined;
  "page.create_not_allowed": undefined;
  "page.edit_not_allowed": undefined;
  "page.move_not_allowed": undefined;
  "page.move_target_not_allowed": undefined;
  "page.publish_not_allowed": undefined;
  "page.publish_needs_shared_space": undefined;
  "page.delete_not_allowed": undefined;
  "page.restore_not_allowed": undefined;
  "page.subtree_locked_delete": undefined;
  "page.subtree_locked_move": undefined;
  "page.changed_elsewhere": undefined;
  "page.shared_into_private": undefined;
  "page.duplicate_memory": undefined;
  "page.duplicate_too_many": { max: number };

  "proposal.already_decided": undefined;

  "read_request.not_allowed": undefined;
  "read_request.private_note": undefined;
  "read_request.nobody": undefined;
  "read_request.not_asked": undefined;
  "read_request.unchanged": undefined;
  "read_request.outdated": undefined;
  "read_request.reminded_today": undefined;

  "restriction.too_many_subjects": { max: number };
  "restriction.private_note": undefined;
  "restriction.not_allowed": undefined;

  "review.shared_wiki_only": undefined;
  "review.interval_invalid": undefined;

  "share.private_note": undefined;
  "share.not_allowed": undefined;
  "share.off": undefined;
  "share.draft": undefined;
  "share.managers_only": undefined;

  "export.space_too_large": { maxGb: number };

  "skill.shared_wiki_only": undefined;
  "skill.not_allowed": undefined;
  "skill.description_missing": undefined;
  "skill.description_too_long": { max: number };
  "skill.name_invalid": { max: number };
  "skill.name_taken": { name: string };
  "skill.too_many": { max: number };

  "space.create_not_allowed": undefined;
  "space.name_missing": undefined;
  "space.personal_locked": undefined;
  "space.manager_only": undefined;

  "task.changed": undefined;
  "task.not_allowed": undefined;

  "template.name_missing": undefined;
  "template.name_too_long": { max: number };
  "template.not_allowed": undefined;
  "template.shared_only": undefined;
  "template.too_many": { max: number };

  "webhook.event_unknown": { event: string };
  "webhook.too_many": { max: number };

  "workspace.slug_taken": undefined;
  "workspace.create_not_allowed": undefined;
  "workspace.too_many": { max: number };
} & { [K in NotFoundKind as `not_found.${K}`]: undefined } & UrlErrorDetails &
  SsoErrorDetails;

export type UiErrorReason = keyof UiErrorDetails;

/**
 * Reasons only AI and API clients meet (a browser session never sees them): they read the English message,
 * so these have no translated text.
 */
export type ApiErrorReason =
  // Credentials and the workspace AI switches.
  | "api.key_invalid"
  | "api.key_unbound"
  | "api.access_off"
  | "api.write_not_allowed"
  | "api.scope_missing"
  | "api.browser_only"
  // `details.reason` names the switch (see AI_WRITE_DENIED and AI_HIDDEN in access.ts).
  | "ai.write_denied"
  | "ai.review_required"
  | "ai.space_hidden"
  // Arguments of AI tools and of the section-edit and proposal payloads.
  | "edit.section_missing"
  | "edit.section_not_found"
  | "edit.section_ambiguous"
  | "edit.section_required"
  | "memory.expiry_invalid"
  | "memory.nothing_left"
  | "proposal.title_missing"
  | "proposal.shared_wiki_only"
  | "proposal.kind_unsupported"
  | "proposal.payload_invalid"
  | "proposal.base_outdated"
  | "mcp.page_ref_invalid"
  | "mcp.page_not_found"
  | "mcp.space_not_found"
  | "mcp.recall_arguments";

export type ErrorReason = UiErrorReason | ApiErrorReason;

type Extra = Record<string, unknown>;

/** The details argument of a reason: required and typed where the message interpolates values. */
export type ErrorDetailsArg<R extends ErrorReason> = R extends UiErrorReason
  ? UiErrorDetails[R] extends undefined
    ? [details?: Extra]
    : [details: UiErrorDetails[R] & Extra]
  : [details?: Extra];
