import {
  type ErrorDetailsArg,
  type ErrorReason,
  NOT_FOUND_LABELS,
  type NotFoundKind,
} from "./error-reasons.ts";

/** Domain errors. The API layer maps `code` to an HTTP status; messages are safe to show users. */
export type DomainErrorCode = "UNAUTHORIZED" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "INVALID";

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly details: Record<string, unknown> | undefined;
  /** The stable id of what went wrong; the web app translates by it (see error-reasons.ts). */
  readonly reason: ErrorReason | undefined;

  constructor(
    code: DomainErrorCode,
    message: string,
    details?: Record<string, unknown>,
    reason?: ErrorReason,
  ) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.details = details;
    this.reason = reason;
  }
}

export const unauthorized = (message = "Sign in to continue.") =>
  new DomainError("UNAUTHORIZED", message, undefined, "access.sign_in_required");
export const forbidden = (
  reason: ErrorReason = "access.denied",
  message = "You do not have access to this.",
) => new DomainError("FORBIDDEN", message, undefined, reason);
export const notFound = (what: NotFoundKind) =>
  new DomainError("NOT_FOUND", `${NOT_FOUND_LABELS[what]} not found.`, undefined, `not_found.${what}`);
export const conflict = <R extends ErrorReason>(
  reason: R,
  message: string,
  ...[details]: ErrorDetailsArg<R>
) => new DomainError("CONFLICT", message, details, reason);
export const invalid = <R extends ErrorReason>(
  reason: R,
  message: string,
  ...[details]: ErrorDetailsArg<R>
) => new DomainError("INVALID", message, details, reason);
