import type { CallToolResult } from "@modelcontextprotocol/server";
import { AI_WRITE_DENIED, type AiWriteDenial, aiWriteDenial } from "@octavo/core/access";
import { appendAudit, type AuditEntry } from "@octavo/core/audit";
import { DomainError } from "@octavo/core/errors";
import { hasScope, workspacePolicy } from "@octavo/core/principal";
import type { ToolContext } from "./context.ts";

export type ToolAction =
  | "ai.search"
  | "ai.fetch"
  | "ai.list_spaces"
  | "ai.list_pages"
  | "ai.recent_changes"
  | "ai.company_context"
  | "ai.use_skill"
  | "ai.report_gap"
  | "ai.page_create"
  | "ai.page_update"
  | "ai.list_tasks"
  | "ai.complete_task"
  | "ai.recall"
  | "ai.remember"
  | "ai.forget";

type FailureKind =
  | "ai_access_off"
  | "ai_write_off"
  | "read_only_credential"
  | "space_ai_read_only"
  | "space_ai_off"
  | "credential_spaces"
  | "memory_off_workspace"
  | "memory_off_person"
  | "memory_undecided"
  | "notes_not_granted"
  | "not_found"
  | "forbidden"
  | "invalid"
  | "conflict"
  | "unavailable"
  | "error";

/** A tool failure whose message is written for the model and safe to show. */
export class ToolFailure extends Error {
  readonly kind: FailureKind;
  constructor(kind: FailureKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

export const MESSAGES = {
  aiAccessOff:
    "AI access is turned off for this Octavo workspace, so nothing can be read or changed. A workspace owner or admin can turn it on in Octavo under Settings > Integrations.",
  notesNotGranted:
    "This connection was not given access to the person's private notes and memory, so they do not exist for it. To use them, the person reconnects and allows private notes, or uses an API key with the notes scope. The shared wiki still works.",
  unexpected: "Octavo could not complete this request because of an unexpected error. Try again in a moment.",
} as const;

const DENIAL_KIND: Record<AiWriteDenial, FailureKind> = {
  aiWriteOff: "ai_write_off",
  readOnly: "read_only_credential",
  spaceReadOnly: "space_ai_read_only",
  memoryOffWorkspace: "memory_off_workspace",
  memoryOffPerson: "memory_off_person",
  memoryUndecided: "memory_undecided",
};

/** Where the person turns AI memory on. */
export const memoryUrl = (ctx: Pick<ToolContext, "baseUrl">) => `${ctx.baseUrl}/memory`;

/** The denial text for the model; the opt-in one names the page where the person turns memory on. */
const denialMessage = (ctx: ToolContext, denial: AiWriteDenial, message: string) =>
  denial === "memoryUndecided" ? `${message} ${memoryUrl(ctx)}` : message;

export type ToolOutcome<S> = {
  text: string;
  structured: S;
  target?: AuditEntry["target"];
  /** Counts and flags only: never titles, content or search words. */
  metadata?: Record<string, unknown>;
  /** The call read or wrote the person's private notes: the audit row then names no page. */
  private?: boolean;
};

/**
 * What a tool needs before it runs. `content` writes go to the shared wiki or the private space, which is
 * only known once the target is resolved, so core checks them per space.
 */
export type ToolAccess = "read" | "content" | "notes_read" | "notes_write";

type ToolSpec = {
  action: ToolAction;
  access: ToolAccess;
  /**
   * What the call asked for, recorded in the audit row even when it fails. Never titles, Markdown or
   * search words that may concern private notes.
   */
  request: Record<string, unknown>;
  /** Recorded like `request`, except when the call touched private notes (page ids, for example). */
  publicRequest?: Record<string, unknown>;
  target?: AuditEntry["target"];
};

function asFailure(ctx: ToolContext, error: unknown): ToolFailure {
  if (error instanceof ToolFailure) return error;
  if (error instanceof DomainError) {
    const reason = error.details?.reason as AiWriteDenial | "spaceAiOff" | "credentialSpaces" | undefined;
    if (reason === "spaceAiOff") return new ToolFailure("space_ai_off", error.message);
    if (reason === "credentialSpaces") return new ToolFailure("credential_spaces", error.message);
    if (reason && reason in DENIAL_KIND) {
      return new ToolFailure(DENIAL_KIND[reason], denialMessage(ctx, reason, error.message));
    }
    const kind = {
      NOT_FOUND: "not_found",
      FORBIDDEN: "forbidden",
      INVALID: "invalid",
      CONFLICT: "conflict",
      UNAUTHORIZED: "forbidden",
    } as const;
    return new ToolFailure(kind[error.code], error.message);
  }
  console.error("[mcp] tool error", error);
  return new ToolFailure("error", MESSAGES.unexpected);
}

async function assertAllowed(ctx: ToolContext, access: ToolAccess) {
  const policy = await workspacePolicy(ctx.db, ctx.principal);
  if (!policy.aiAccessEnabled) throw new ToolFailure("ai_access_off", MESSAGES.aiAccessOff);
  if (access === "notes_read" || access === "notes_write") {
    if (!hasScope(ctx.principal, "notes"))
      throw new ToolFailure("notes_not_granted", MESSAGES.notesNotGranted);
  }
  if (access === "notes_write") {
    const denial = aiWriteDenial(ctx.principal, policy, "personal");
    if (denial)
      throw new ToolFailure(DENIAL_KIND[denial], denialMessage(ctx, denial, AI_WRITE_DENIED[denial]));
  }
}

/**
 * What an audit row of a call that touched private notes keeps: counts and flags (what the person's access
 * log shows) and the client. Never refs, space or parent ids, kinds, tags or redaction counts.
 */
const PRIVATE_AUDIT_KEYS = new Set([
  "client",
  "clientId",
  "withQuery",
  "timeline",
  "update",
  "limit",
  "chars",
  "count",
  "resultCount",
  "privateCount",
  "missingCount",
  "rejectedCount",
  "alternativeCount",
  "similarCount",
  "outcome_kind",
  "mode",
  "best",
  "days",
  "scope",
  "memoryOff",
  "memoryUndecided",
]);

const privateOnly = (metadata: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(metadata).filter(([key]) => PRIVATE_AUDIT_KEYS.has(key)));

/**
 * Runs one tool call: checks the workspace AI switches and the credential's scopes, maps domain errors
 * to readable tool errors, and appends exactly one audit row whatever the outcome.
 */
export async function runTool<S extends Record<string, unknown>>(
  ctx: ToolContext,
  spec: ToolSpec,
  body: () => Promise<ToolOutcome<S>>,
): Promise<CallToolResult> {
  let result: CallToolResult;
  let audit: AuditEntry;
  // `client` names the AI client in the person's own access log.
  const base = {
    ...spec.request,
    ...(ctx.clientId ? { clientId: ctx.clientId } : {}),
    ...(ctx.principal.client ? { client: ctx.principal.client } : {}),
  };
  try {
    await assertAllowed(ctx, spec.access);
    const outcome = await body();
    result = { content: [{ type: "text", text: outcome.text }], structuredContent: outcome.structured };
    // Admins read the audit log: calls that touched private notes say so, but name no page or title.
    const target = outcome.private ? undefined : (outcome.target ?? spec.target);
    const metadata = { ...base, ...spec.publicRequest, ...outcome.metadata };
    audit = {
      action: spec.action,
      ...(target ? { target } : {}),
      metadata: outcome.private
        ? { ...privateOnly(metadata), private: true, outcome: "ok" }
        : { ...metadata, outcome: "ok" },
    };
  } catch (error) {
    const failure = asFailure(ctx, error);
    result = { content: [{ type: "text", text: failure.message }], isError: true };
    // A failed call may have been aimed at a private note (a missing or hidden id looks the same), so with
    // the notes scope it keeps only what a private call keeps.
    const mayBePrivate = hasScope(ctx.principal, "notes");
    audit = {
      action: spec.action,
      ...(!mayBePrivate && spec.target ? { target: spec.target } : {}),
      metadata: mayBePrivate
        ? { ...privateOnly(base), outcome: failure.kind }
        : { ...base, ...spec.publicRequest, outcome: failure.kind },
    };
  }
  await appendAudit(ctx.db, ctx.principal, audit, ctx.meta);
  return result;
}
