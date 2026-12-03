/** Domain errors. The API layer maps `code` to an HTTP status; messages are safe to show users. */
export type DomainErrorCode = "UNAUTHORIZED" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "INVALID";

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: DomainErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.details = details;
  }
}

export const unauthorized = (message = "Sign in to continue.") => new DomainError("UNAUTHORIZED", message);
export const forbidden = (message = "You do not have access to this.") =>
  new DomainError("FORBIDDEN", message);
export const notFound = (what: string) => new DomainError("NOT_FOUND", `${what} not found.`);
export const conflict = (message: string, details?: Record<string, unknown>) =>
  new DomainError("CONFLICT", message, details);
export const invalid = (message: string, details?: Record<string, unknown>) =>
  new DomainError("INVALID", message, details);
