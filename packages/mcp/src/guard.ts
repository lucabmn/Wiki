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
  | "ai.page_create"
  | "ai.page_update"
  | "ai.recall"
  | "ai.remember"
  | "ai.forget";

type FailureKind =
  | "ai_access_off"
  | "ai_write_off"
  | "read_only_credential"
  | "memory_off_workspace"
  | "memory_off_person"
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
  memoryOffWorkspace: "memory_off_workspace",
  memoryOffPerson: "memory_off_person",
};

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
  target?: AuditEntry["target"];
};

function asFailure(error: unknown): ToolFailure {
  if (error instanceof ToolFailure) return error;
  if (error instanceof DomainError) {
    const reason = error.details?.reason as AiWriteDenial | undefined;
    if (reason && reason in DENIAL_KIND) return new ToolFailure(DENIAL_KIND[reason], error.message);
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
    if (denial) throw new ToolFailure(DENIAL_KIND[denial], AI_WRITE_DENIED[denial]);
  }
}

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
  const base = { ...spec.request, ...(ctx.clientId ? { clientId: ctx.clientId } : {}) };
  try {
    await assertAllowed(ctx, spec.access);
    const outcome = await body();
    result = { content: [{ type: "text", text: outcome.text }], structuredContent: outcome.structured };
    // Admins read the audit log: calls that touched private notes say so, but name no page or title.
    const target = outcome.private ? undefined : (outcome.target ?? spec.target);
    audit = {
      action: spec.action,
      ...(target ? { target } : {}),
      metadata: {
        ...base,
        ...outcome.metadata,
        ...(outcome.private ? { private: true } : {}),
        outcome: "ok",
      },
    };
  } catch (error) {
    const failure = asFailure(error);
    result = { content: [{ type: "text", text: failure.message }], isError: true };
    audit = { action: spec.action, target: spec.target, metadata: { ...base, outcome: failure.kind } };
  }
  await appendAudit(ctx.db, ctx.principal, audit, ctx.meta);
  return result;
}
