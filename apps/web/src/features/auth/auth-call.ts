import { m } from "@octavo/i18n/messages";
import { MIN_PASSWORD } from "./signup-form.tsx";

/** Better Auth client calls resolve to `{ data, error }`; these helpers turn that into throw-on-error for React Query. */

export type AuthFailure = { status?: number; code?: string; message?: string };

export class AuthCallError extends Error {
  readonly status: number | undefined;
  readonly code: string | undefined;
  constructor(failure: AuthFailure) {
    // Resolved once, when the call fails: these errors are shown right away, in the language of that page.
    super(authErrorMessage(failure));
    this.name = "AuthCallError";
    this.status = failure.status;
    this.code = failure.code;
  }
}

// Better Auth's error codes (and the two of packages/auth/src/server.ts) that a person can meet in the app.
// Message functions, not strings: the text is resolved when the error is shown, in the reader's language.
const MESSAGES: Record<string, () => string> = {
  // Signing in and up
  INVALID_EMAIL_OR_PASSWORD: m.auth_login_error_credentials,
  INVALID_EMAIL: m.auth_signup_error_email_invalid,
  EMAIL_NOT_VERIFIED: m.auth_login_error_email_not_verified,
  USER_ALREADY_EXISTS: m.auth_signup_error_not_created,
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: m.auth_signup_error_not_created,
  FAILED_TO_CREATE_USER: m.auth_signup_error_not_created,
  SIGNUP_CLOSED: m.auth_signup_error_invite_only,
  USER_NOT_FOUND: m.errors_auth_account_not_found,
  USER_EMAIL_NOT_FOUND: m.errors_auth_account_not_found,
  ACCOUNT_NOT_FOUND: m.errors_auth_account_not_found,
  CREDENTIAL_ACCOUNT_NOT_FOUND: m.errors_auth_no_password,
  PROVIDER_NOT_FOUND: m.auth_login_error_sso_unavailable,
  INVALID_TOKEN: m.errors_auth_link_expired,
  TOKEN_EXPIRED: m.errors_auth_link_expired,
  FAILED_TO_CREATE_SESSION: m.errors_auth_sign_in_failed,
  FAILED_TO_GET_SESSION: m.errors_auth_sign_in_failed,
  UNABLE_TO_CREATE_SESSION: m.errors_auth_sign_in_failed,
  SESSION_REQUIRED: m.errors_access_sign_in_required,
  INVALID_ORIGIN: m.errors_auth_untrusted_origin,
  MISSING_OR_NULL_ORIGIN: m.errors_auth_untrusted_origin,
  INVALID_CALLBACK_URL: m.errors_auth_untrusted_origin,
  INVALID_REDIRECT_URL: m.errors_auth_untrusted_origin,
  INVALID_ERROR_CALLBACK_URL: m.errors_auth_untrusted_origin,
  INVALID_NEW_USER_CALLBACK_URL: m.errors_auth_untrusted_origin,
  CROSS_SITE_NAVIGATION_LOGIN_BLOCKED: m.errors_auth_untrusted_origin,
  // Account
  VALIDATION_ERROR: m.errors_auth_check_input,
  MISSING_FIELD: m.errors_auth_check_input,
  FIELD_NOT_ALLOWED: m.errors_auth_check_input,
  FAILED_TO_UPDATE_USER: m.errors_auth_account_not_saved,
  EMAIL_CAN_NOT_BE_UPDATED: m.errors_auth_email_change_disabled,
  CHANGE_EMAIL_DISABLED: m.errors_auth_email_change_disabled,
  INVALID_PASSWORD: m.auth_error_invalid_password,
  PASSWORD_TOO_SHORT: () => m.common_password_too_short({ min: MIN_PASSWORD }),
  PASSWORD_TOO_LONG: m.auth_error_password_too_long,
  PASSWORD_COMPROMISED: m.auth_error_password_compromised,
  INVALID_CODE: m.auth_error_invalid_code,
  INVALID_TWO_FACTOR_CODE: m.auth_error_invalid_code,
  SESSION_EXPIRED: m.auth_error_session_not_fresh,
  SESSION_NOT_FRESH: m.auth_error_session_not_fresh,
  // Two-step verification
  INVALID_BACKUP_CODE: m.auth_error_invalid_backup_code,
  OTP_HAS_EXPIRED: m.auth_error_invalid_code,
  TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: m.auth_error_too_many_codes,
  ACCOUNT_TEMPORARILY_LOCKED: m.errors_auth_account_locked,
  INVALID_TWO_FACTOR_COOKIE: m.auth_two_factor_error_timed_out,
  TWO_FACTOR_NOT_ENABLED: m.errors_auth_two_factor_not_enabled,
  TOTP_NOT_ENABLED: m.errors_auth_two_factor_not_enabled,
  TOTP_NOT_CONFIGURED: m.errors_auth_two_factor_not_enabled,
  OTP_NOT_ENABLED: m.errors_auth_two_factor_not_enabled,
  OTP_NOT_CONFIGURED: m.errors_auth_two_factor_not_enabled,
  BACKUP_CODES_NOT_ENABLED: m.errors_auth_two_factor_not_enabled,
  TOTP_ALREADY_ENABLED: m.errors_auth_two_factor_already_enabled,
  // Passkeys
  CHALLENGE_NOT_FOUND: m.errors_auth_passkey_failed,
  FAILED_TO_VERIFY_REGISTRATION: m.errors_auth_passkey_failed,
  AUTHENTICATION_FAILED: m.errors_auth_passkey_failed,
  UNKNOWN_ERROR: m.errors_auth_passkey_failed,
  PASSKEY_NOT_FOUND: m.errors_auth_passkey_not_found,
  YOU_ARE_NOT_ALLOWED_TO_REGISTER_THIS_PASSKEY: m.errors_auth_passkey_not_allowed,
  PREVIOUSLY_REGISTERED: m.errors_auth_passkey_already_registered,
  REGISTRATION_CANCELLED: m.errors_auth_passkey_cancelled,
  AUTH_CANCELLED: m.errors_auth_passkey_cancelled,
  FAILED_TO_UPDATE_PASSKEY: m.errors_auth_passkey_not_saved,
  // Workspace, members and invitations
  INVALID_WORKSPACE_ROLE: m.errors_auth_role_invalid,
  ROLE_NOT_FOUND: m.errors_auth_role_invalid,
  ORGANIZATION_NOT_FOUND: m.errors_auth_workspace_not_found,
  NO_ACTIVE_ORGANIZATION: m.errors_access_no_workspace,
  ORGANIZATION_ALREADY_EXISTS: m.auth_onboarding_error_slug_taken,
  ORGANIZATION_SLUG_ALREADY_TAKEN: m.auth_onboarding_error_slug_taken,
  USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION: m.errors_access_not_a_member,
  YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION: m.errors_access_not_a_member,
  YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_ORGANIZATION: m.errors_auth_workspace_update_not_allowed,
  YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_ORGANIZATION: m.errors_auth_workspace_delete_not_allowed,
  YOU_ARE_NOT_ALLOWED_TO_CREATE_A_NEW_ORGANIZATION: m.errors_auth_workspace_create_not_allowed,
  YOU_HAVE_REACHED_THE_MAXIMUM_NUMBER_OF_ORGANIZATIONS: m.errors_auth_workspace_create_not_allowed,
  MEMBER_NOT_FOUND: m.errors_auth_member_not_found,
  ORGANIZATION_MEMBERSHIP_LIMIT_REACHED: m.errors_auth_member_limit,
  INVITATION_NOT_FOUND: m.errors_auth_invitation_not_found,
  FAILED_TO_RETRIEVE_INVITATION: m.errors_auth_invitation_not_found,
  YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION: m.errors_auth_invitation_wrong_recipient,
  EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION: m.errors_auth_invitation_verify_email,
  EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION: m.errors_auth_invitation_verify_email,
  YOU_ARE_NOT_ALLOWED_TO_CANCEL_THIS_INVITATION: m.errors_auth_invitation_cancel_not_allowed,
  YOU_ARE_NOT_ALLOWED_TO_LIST_INVITATIONS: m.errors_auth_invitation_list_not_allowed,
  INVITER_IS_NO_LONGER_A_MEMBER_OF_THE_ORGANIZATION: m.errors_auth_invitation_inviter_left,
  YOU_ARE_NOT_ALLOWED_TO_INVITE_USER_WITH_THIS_ROLE: m.errors_auth_invitation_role_not_allowed,
  INVITATION_LIMIT_REACHED: m.errors_auth_invitation_limit,
  YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER: m.auth_error_last_owner,
  YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER: m.auth_error_last_owner,
  USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: m.auth_error_already_member,
  USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION: m.auth_error_already_invited,
  YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION: m.auth_error_invite_not_allowed,
  YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER: m.auth_error_update_member_not_allowed,
  YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER: m.auth_error_delete_member_not_allowed,
};

/**
 * User-facing message for a failed Better Auth call. `fallback` is what the screen says when nothing more
 * specific is known ("The workspace could not be saved.").
 */
export function authErrorMessage(
  failure: AuthFailure | null | undefined,
  fallback: string = m.common_error_generic(),
): string {
  if (!failure) return fallback;
  if (failure.status === 429) return m.common_error_rate_limited();
  const known = failure.code && Object.hasOwn(MESSAGES, failure.code) ? MESSAGES[failure.code] : undefined;
  if (known) return known();
  if (failure.status === 401) return m.errors_access_sign_in_required();
  if (failure.status === 403) return m.common_error_forbidden();
  if (!failure.status || failure.status >= 500) return fallback;
  // Better Auth's own text (English) for the few codes without a message of ours.
  return failure.message && failure.message.length < 160 ? failure.message : fallback;
}

/** Await a Better Auth client call and return its data, throwing an `AuthCallError` on failure. */
export async function authCall<R extends { data: unknown; error: AuthFailure | null }>(
  call: Promise<R>,
): Promise<NonNullable<R["data"]>> {
  const result = await call;
  if (result.error) throw new AuthCallError(result.error);
  return result.data as NonNullable<R["data"]>;
}
