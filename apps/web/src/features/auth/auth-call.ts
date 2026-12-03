/** Better Auth client calls resolve to `{ data, error }`; these helpers turn that into throw-on-error for React Query. */

export type AuthFailure = { status?: number; code?: string; message?: string };

export class AuthCallError extends Error {
  readonly status: number | undefined;
  readonly code: string | undefined;
  constructor(failure: AuthFailure) {
    super(authErrorMessage(failure));
    this.name = "AuthCallError";
    this.status = failure.status;
    this.code = failure.code;
  }
}

const MESSAGES: Record<string, string> = {
  INVALID_PASSWORD: "That password is not right.",
  PASSWORD_TOO_SHORT: "Use at least 10 characters.",
  PASSWORD_TOO_LONG: "That password is too long.",
  PASSWORD_COMPROMISED:
    "That password appears in known data breaches. Choose one you have not used anywhere else.",
  INVALID_CODE: "That code is not right. Codes change every 30 seconds.",
  INVALID_TWO_FACTOR_CODE: "That code is not right. Codes change every 30 seconds.",
  INVALID_BACKUP_CODE: "That backup code is not right, or it was already used.",
  TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: "Too many wrong codes. Start again.",
  SESSION_EXPIRED: "For your security, sign in again before changing this.",
  SESSION_NOT_FRESH: "For your security, sign in again before changing this.",
  YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER: "A workspace needs at least one owner.",
  YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER: "A workspace needs at least one owner.",
  USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: "That person is already a member.",
  USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION: "That person already has a pending invitation.",
  YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION: "Only owners and admins can invite people.",
  YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER: "You cannot change this member's role.",
  YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER: "You cannot remove this member.",
};

export function authErrorMessage(failure: AuthFailure | null | undefined): string {
  if (!failure) return "Something went wrong. Try again.";
  if (failure.status === 429) return "Too many attempts. Wait a minute, then try again.";
  if (failure.code && MESSAGES[failure.code]) return MESSAGES[failure.code] as string;
  if (failure.status === 403) return "You are not allowed to do that.";
  return failure.message && failure.message.length < 160
    ? failure.message
    : "Something went wrong. Try again.";
}

/** Await a Better Auth client call and return its data, throwing an `AuthCallError` on failure. */
export async function authCall<R extends { data: unknown; error: AuthFailure | null }>(
  call: Promise<R>,
): Promise<NonNullable<R["data"]>> {
  const result = await call;
  if (result.error) throw new AuthCallError(result.error);
  return result.data as NonNullable<R["data"]>;
}
