import type { UrlLabel } from "@octavo/auth/reasons";
import type { UiErrorDetails, UiErrorReason } from "@octavo/core/error-reasons";
import { m } from "@octavo/i18n/messages";
import { ORPCError } from "@orpc/client";
import { formatNumber } from "./format.ts";

const URL_LABELS: Record<UrlLabel, () => string> = {
  url: m.errors_url_label_url,
  issuer: m.errors_url_label_issuer,
  discovery: m.errors_url_label_discovery,
  authorization_endpoint: m.errors_url_label_authorization_endpoint,
  token_endpoint: m.errors_url_label_token_endpoint,
  keys_endpoint: m.errors_url_label_keys_endpoint,
  userinfo_endpoint: m.errors_url_label_userinfo_endpoint,
  webhook: m.errors_url_label_webhook,
};

/** The details of a URL error with the URL's name in the reader's language. */
const named = <D extends { label: UrlLabel }>(details: D) => ({
  ...details,
  label: (URL_LABELS[details.label] ?? URL_LABELS.url)(),
});

const list = (values: readonly number[]) => values.join(", ");

/**
 * The text of every reason the API can refuse a person with (see @octavo/core/error-reasons). Message
 * functions, not strings: the text is resolved when the error is shown, in the reader's language. A reason
 * without an entry fails type checking here.
 */
export const REASON_MESSAGES: { [R in UiErrorReason]: (details: UiErrorDetails[R]) => string } = {
  "access.sign_in_required": () => m.errors_access_sign_in_required(),
  "access.denied": () => m.errors_access_denied(),
  "access.admin_only": () => m.errors_access_admin_only(),
  "access.not_a_member": () => m.errors_access_not_a_member(),
  "access.no_workspace": () => m.errors_access_no_workspace(),

  "not_found.api_key": () => m.errors_not_found_api_key(),
  "not_found.application": () => m.errors_not_found_application(),
  "not_found.comment": () => m.errors_not_found_comment(),
  "not_found.connection": () => m.errors_not_found_connection(),
  "not_found.file": () => m.errors_not_found_file(),
  "not_found.group": () => m.errors_not_found_group(),
  "not_found.memory": () => m.errors_not_found_memory(),
  "not_found.notice": () => m.errors_not_found_notice(),
  "not_found.page": () => m.errors_not_found_page(),
  "not_found.private_space": () => m.errors_not_found_private_space(),
  "not_found.proposal": () => m.errors_not_found_proposal(),
  "not_found.space": () => m.errors_not_found_space(),
  "not_found.version": () => m.errors_not_found_version(),
  "not_found.webhook": () => m.errors_not_found_webhook(),
  "not_found.workspace": () => m.errors_not_found_workspace(),

  "task.changed": () => m.errors_task_changed(),
  "task.not_allowed": () => m.errors_task_not_allowed(),

  "comment.empty": () => m.errors_comment_empty(),
  "comment.too_long": ({ max }) => m.errors_comment_too_long({ max: formatNumber(max) }),
  "comment.parent_elsewhere": () => m.errors_comment_parent_elsewhere(),
  "comment.resolve_reply": () => m.errors_comment_resolve_reply(),
  "comment.not_allowed": () => m.errors_comment_not_allowed(),
  "comment.edit_own_only": () => m.errors_comment_edit_own_only(),
  "comment.delete_own_only": () => m.errors_comment_delete_own_only(),
  "comment.resolve_not_allowed": () => m.errors_comment_resolve_not_allowed(),

  "file.upload_not_allowed": () => m.errors_file_upload_not_allowed(),

  "group.name_missing": () => m.errors_group_name_missing(),
  "group.name_too_long": ({ max }) => m.errors_group_name_too_long({ max }),
  "group.name_taken": ({ name }) => m.errors_group_name_taken({ name }),
  "group.synced": () => m.errors_group_synced(),
  "group.sole_restriction": ({ name, pages }) => m.errors_group_sole_restriction({ name, pages }),
  "group.members_outside": () => m.errors_group_members_outside(),

  "subject.person_unknown": () => m.errors_subject_person_unknown(),
  "subject.group_unknown": () => m.errors_subject_group_unknown(),

  "integration.too_many_spaces": ({ max }) => m.errors_integration_too_many_spaces({ max }),
  "integration.spaces_not_shared": () => m.errors_integration_spaces_not_shared(),
  "integration.key_needs_read": () => m.errors_integration_key_needs_read(),
  "integration.key_viewer_write": () => m.errors_integration_key_viewer_write(),
  "integration.key_own_only": () => m.errors_integration_key_own_only(),
  "integration.others_admin_only": () => m.errors_integration_others_admin_only(),

  "memory.erase_confirmation": ({ phrase }) => m.errors_memory_erase_confirmation({ phrase }),
  "memory.retention_cap_invalid": ({ months }) =>
    m.errors_memory_retention_cap_invalid({ months: list(months) }),
  "memory.retention_invalid": ({ months }) => m.errors_memory_retention_invalid({ months: list(months) }),
  "memory.import_too_long": ({ max }) => m.errors_memory_import_too_long({ max: formatNumber(max) }),
  "memory.import_empty": () => m.errors_memory_import_empty(),
  "memory.import_too_many": ({ max }) => m.errors_memory_import_too_many({ max: formatNumber(max) }),
  "memory.private_space_only": () => m.errors_memory_private_space_only(),

  "page.position_not_sibling": () => m.errors_page_position_not_sibling(),
  "page.parent_elsewhere": () => m.errors_page_parent_elsewhere(),
  "page.child_not_allowed": () => m.errors_page_child_not_allowed(),
  "page.move_into_itself": () => m.errors_page_move_into_itself(),
  "page.create_not_allowed": () => m.errors_page_create_not_allowed(),
  "page.edit_not_allowed": () => m.errors_page_edit_not_allowed(),
  "page.move_not_allowed": () => m.errors_page_move_not_allowed(),
  "page.move_target_not_allowed": () => m.errors_page_move_target_not_allowed(),
  "page.publish_not_allowed": () => m.errors_page_publish_not_allowed(),
  "page.publish_needs_shared_space": () => m.errors_page_publish_needs_shared_space(),
  "page.delete_not_allowed": () => m.errors_page_delete_not_allowed(),
  "page.restore_not_allowed": () => m.errors_page_restore_not_allowed(),
  "page.subtree_locked_delete": () => m.errors_page_subtree_locked_delete(),
  "page.subtree_locked_move": () => m.errors_page_subtree_locked_move(),
  "page.changed_elsewhere": () => m.errors_page_changed_elsewhere(),
  "page.shared_into_private": () => m.errors_page_shared_into_private(),

  "proposal.already_decided": () => m.errors_proposal_already_decided(),

  "restriction.too_many_subjects": ({ max }) => m.errors_restriction_too_many_subjects({ max }),
  "restriction.private_note": () => m.errors_restriction_private_note(),
  "restriction.not_allowed": () => m.errors_restriction_not_allowed(),

  "not_found.template": () => m.errors_not_found_template(),
  "template.name_missing": () => m.errors_template_name_missing(),
  "template.name_too_long": ({ max }) => m.errors_template_name_too_long({ max }),
  "template.not_allowed": () => m.errors_template_not_allowed(),
  "template.shared_only": () => m.errors_template_shared_only(),
  "template.too_many": ({ max }) => m.errors_template_too_many({ max }),
  "file.copy_too_much": () => m.errors_file_copy_too_much(),
  "page.duplicate_memory": () => m.errors_page_duplicate_memory(),
  "page.duplicate_too_many": ({ max }) => m.errors_page_duplicate_too_many({ max }),
  "not_found.read_request": () => m.errors_not_found_read_request(),
  "read_request.not_allowed": () => m.errors_read_request_not_allowed(),
  "read_request.private_note": () => m.errors_read_request_private_note(),
  "read_request.nobody": () => m.errors_read_request_nobody(),
  "read_request.not_asked": () => m.errors_read_request_not_asked(),
  "read_request.unchanged": () => m.errors_read_request_unchanged(),
  "read_request.outdated": () => m.errors_read_request_outdated(),
  "read_request.reminded_today": () => m.errors_read_request_reminded_today(),

  "not_found.share": () => m.errors_not_found_share(),
  "share.private_note": () => m.errors_share_private_note(),
  "share.not_allowed": () => m.errors_share_not_allowed(),
  "share.off": () => m.errors_share_off(),
  "share.draft": () => m.errors_share_draft(),
  "share.managers_only": () => m.errors_share_managers_only(),
  "export.space_too_large": ({ maxGb }) => m.errors_export_space_too_large({ maxGb }),

  "space.create_not_allowed": () => m.errors_space_create_not_allowed(),
  "space.name_missing": () => m.errors_space_name_missing(),
  "space.personal_locked": () => m.errors_space_personal_locked(),
  "space.manager_only": () => m.errors_space_manager_only(),

  "webhook.event_unknown": ({ event }) => m.errors_webhook_event_unknown({ event }),
  "webhook.too_many": ({ max }) => m.errors_webhook_too_many({ max }),

  "workspace.slug_taken": () => m.errors_workspace_slug_taken(),
  "workspace.create_not_allowed": () => m.errors_workspace_create_not_allowed(),
  "workspace.too_many": ({ max }) => m.errors_workspace_too_many({ max }),

  "url.invalid": (details) => m.errors_url_invalid(named(details)),
  "url.not_https": (details) => m.errors_url_not_https(named(details)),
  "url.credentials": (details) => m.errors_url_credentials(named(details)),
  "url.private_address": (details) => m.errors_url_private_address(named(details)),
  "url.host_unresolved": (details) => m.errors_url_host_unresolved(named(details)),
  "url.host_private": (details) => m.errors_url_host_private(named(details)),
  "url.timeout": (details) => m.errors_url_timeout(named(details)),
  "url.redirect": (details) => m.errors_url_redirect(named(details)),
  "url.http_status": (details) => m.errors_url_http_status(named(details)),
  "url.too_large": (details) => m.errors_url_too_large(named(details)),
  "url.not_json": (details) => m.errors_url_not_json(named(details)),

  "not_found.gap": () => m.errors_not_found_gap(),
  "not_found.skill": () => m.errors_not_found_skill(),
  "company_ai.text_too_long": ({ max }) => m.errors_company_ai_text_too_long({ max }),
  "company_ai.glossary_too_long": ({ max }) => m.errors_company_ai_glossary_too_long({ max }),
  "gap.question_missing": () => m.errors_gap_question_missing(),
  "review.shared_wiki_only": () => m.errors_review_shared_wiki_only(),
  "review.interval_invalid": () => m.errors_review_interval_invalid(),
  "skill.shared_wiki_only": () => m.errors_skill_shared_wiki_only(),
  "skill.not_allowed": () => m.errors_skill_not_allowed(),
  "skill.description_missing": () => m.errors_skill_description_missing(),
  "skill.description_too_long": ({ max }) => m.errors_skill_description_too_long({ max }),
  "skill.name_invalid": ({ max }) => m.errors_skill_name_invalid({ max }),
  "skill.name_taken": ({ name }) => m.errors_skill_name_taken({ name }),
  "skill.too_many": ({ max }) => m.errors_skill_too_many({ max }),

  "sso.provider_id_invalid": () => m.errors_sso_provider_id_invalid(),
  "sso.provider_id_reserved": ({ id }) => m.errors_sso_provider_id_reserved({ id }),
  "sso.domains_missing": () => m.errors_sso_domains_missing(),
  "sso.domains_too_many": ({ max }) => m.errors_sso_domains_too_many({ max }),
  "sso.domain_invalid": ({ domain }) => m.errors_sso_domain_invalid({ domain }),
  "sso.domain_public": ({ domain }) => m.errors_sso_domain_public({ domain }),
  "sso.tenant_id_invalid": () => m.errors_sso_tenant_id_invalid(),
  "sso.issuer_mismatch": ({ found, expected }) => m.errors_sso_issuer_mismatch({ found, expected }),
  "sso.discovery_incomplete": () => m.errors_sso_discovery_incomplete(),
  "sso.token_auth_unsupported": () => m.errors_sso_token_auth_unsupported(),
  "sso.certificate_invalid": () => m.errors_sso_certificate_invalid(),
  "sso.saml_url_not_https": () => m.errors_sso_saml_url_not_https(),
  "sso.provider_not_found": () => m.errors_sso_provider_not_found(),
  "sso.rejected": () => m.errors_sso_rejected(),
};

/**
 * Our text for the reason an API error carries, or undefined: for a reason this build does not know (an
 * AI/API-only one, or a newer server), and when the details do not fit the message.
 */
export function reasonMessage(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const reason = (data as { reason?: unknown }).reason;
  if (typeof reason !== "string" || !Object.hasOwn(REASON_MESSAGES, reason)) return undefined;
  try {
    return (REASON_MESSAGES[reason as UiErrorReason] as (details: unknown) => string)(data);
  } catch {
    return undefined;
  }
}

export const isNetworkFailure = (error: unknown) =>
  !(error instanceof ORPCError) && error instanceof TypeError && /fetch|network/i.test(error.message);

/** User-facing message for any failed request, safe to show in a toast. */
export function errorMessage(error: unknown, fallback: string = m.common_error_generic()): string {
  if (isNetworkFailure(error)) return m.common_error_unreachable();
  if (!(error instanceof ORPCError)) return fallback;
  const known = reasonMessage(error.data);
  if (known) return known;
  if (error.status >= 500) return fallback;
  // oRPC's own text for input that does not pass a procedure's schema.
  if (error.code === "BAD_REQUEST" && error.message === "Input validation failed") {
    return m.errors_request_invalid();
  }
  // The server's English text, for reasons without a message of ours.
  return error.message || fallback;
}
