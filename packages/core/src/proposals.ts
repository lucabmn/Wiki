import type { Database } from "@octavo/db";
import {
  type AiProposalSourceType,
  type AiProposalStatus,
  aiProposal,
  page,
  type SpaceAiAccess,
  type SpaceKind,
} from "@octavo/db/schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { AI_WRITE_DENIED, aiWriteDenial, canEditPages, pageAccessFor, spaceAccessFor } from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { tasksOf, withTaskDone } from "./chips.ts";
import { conflict, DomainError, forbidden, invalid, notFound } from "./errors.ts";
import { markdownToTiptap, tiptapToMarkdown } from "./markdown.ts";
import { applyContentEdit, type ContentEdit, EDIT_MODES, needsSection } from "./page-edit.ts";
import { createPage, editPage, getPage, updatePage } from "./pages.ts";
import { getSpace } from "./spaces.ts";
import { hasScope, type Principal, principalFromSession, workspacePolicy } from "./principal.ts";
import { setTaskDone } from "./tasks.ts";
import { resolveWikiLinks } from "./wikilinks.ts";

/*
 * Approvals: everything an AI wants to write becomes a proposal for one person, who approves or rejects it
 * in the Inbox. Approving applies it with that person's own principal, so it can never do more than they can.
 */

export type Proposal = typeof aiProposal.$inferSelect;
type Json = Record<string, unknown>;

export type ProposalSource = { type: AiProposalSourceType; id?: string | null; label?: string | null };

export type ApplyContext = { db: Database; principal: Principal; proposal: Proposal; payload: Json };
/** Applies an approved proposal; returns what to store as its result (e.g. the page id). Throw to fail it. */
export type ProposalApplier = (ctx: ApplyContext) => Promise<Json>;

export type PreviewContext = { db: Database; principal: Principal; payload: Json };
/**
 * Runs when a proposal is created, as the assignee: validates the payload and computes the preview (the
 * Inbox renders it). May return a normalised payload.
 */
export type ProposalPreviewer = (ctx: PreviewContext) => Promise<{ preview: Json; payload?: Json }>;

const store = globalThis as typeof globalThis & {
  __octavoProposalAppliers?: Map<string, ProposalApplier>;
  __octavoProposalPreviewers?: Map<string, ProposalPreviewer>;
};
const appliers = (store.__octavoProposalAppliers ??= new Map());
const previewers = (store.__octavoProposalPreviewers ??= new Map());

export function registerProposalApplier(kind: string, apply: ProposalApplier): void {
  appliers.set(kind, apply);
}

export function registerProposalPreview(kind: string, build: ProposalPreviewer): void {
  previewers.set(kind, build);
}

export type CreateProposalInput = {
  organizationId: string;
  /** The person who must approve. */
  assigneeId: string;
  kind: string;
  title: string;
  summary?: string;
  payload: Json;
  /** Merged over the preview the kind computes. */
  preview?: Json;
  source?: ProposalSource;
  /**
   * Whose rights build the preview. Default: the assignee in the app. AI callers pass their own principal,
   * so a preview never shows what their credential could not read.
   */
  previewAs?: Principal;
};

/** Called by the assistant and agents. The preview is computed with the assignee's rights. */
export async function createProposal(db: Database, input: CreateProposalInput): Promise<Proposal> {
  const title = input.title.trim();
  if (!title) throw invalid("proposal.title_missing", "A proposal needs a title.");
  const assignee = await principalFromSession(db, {
    userId: input.assigneeId,
    activeOrganizationId: input.organizationId,
  });
  const built = await previewers.get(input.kind)?.({
    db,
    principal: input.previewAs ?? assignee,
    payload: input.payload,
  });
  const [row] = await db
    .insert(aiProposal)
    .values({
      organizationId: input.organizationId,
      assigneeId: input.assigneeId,
      kind: input.kind,
      title: title.slice(0, 200),
      summary: (input.summary ?? "").trim().slice(0, 2000),
      payload: built?.payload ?? input.payload,
      preview: { ...built?.preview, ...input.preview },
      sourceType: input.source?.type ?? "other",
      sourceId: input.source?.id ?? null,
      sourceLabel: input.source?.label ?? null,
    })
    .returning();
  if (!row) throw new Error("Proposal insert returned no row");
  return row;
}

/** Proposals and their previews are shared-wiki content: credentials without `wiki:read` see none. */
function assertWikiRead(principal: Principal) {
  if (!hasScope(principal, "wiki:read"))
    throw forbidden("api.scope_missing", "This credential cannot read the shared wiki.");
}

const SOURCE_TYPE: Record<Principal["via"], AiProposalSourceType> = {
  oauth: "oauth",
  api_key: "api_key",
  session: "other",
};

export type ProposeInput = {
  kind: "page.create" | "page.edit";
  payload: Json;
  /** One or two sentences for the person: what changes and why. */
  summary?: string;
};

/**
 * An AI client proposes a page change for the connected person to approve in the Inbox. The credential
 * must be allowed to write the shared wiki; approving then applies it with the person's own rights.
 */
export async function proposeChange(
  db: Database,
  principal: Principal,
  input: ProposeInput,
  meta?: RequestMeta,
): Promise<Proposal> {
  assertWikiRead(principal);
  const policy = await workspacePolicy(db, principal);
  const workspaceReason = aiWriteDenial(principal, policy, "standard");
  if (workspaceReason) {
    throw new DomainError(
      "FORBIDDEN",
      AI_WRITE_DENIED[workspaceReason],
      { reason: workspaceReason },
      "ai.write_denied",
    );
  }
  let title: string;
  let target: { kind: SpaceKind; aiAccess: SpaceAiAccess };
  if (input.kind === "page.create") {
    title = `New page "${(str(input.payload.title, "title") as string).trim()}"`;
    target = await getSpace(db, principal, { id: str(input.payload.spaceId, "spaceId") as string });
  } else {
    const current = await getPage(db, principal, str(input.payload.pageId, "pageId") as string);
    title = `Edit "${current.title}"`;
    target = current.space;
  }
  if (target.kind !== "standard")
    throw invalid("proposal.shared_wiki_only", "Proposals are for pages in the shared wiki.");
  // A space may allow AI to read only; proposals are writes too.
  const reason = aiWriteDenial(principal, policy, target);
  if (reason) throw new DomainError("FORBIDDEN", AI_WRITE_DENIED[reason], { reason }, "ai.write_denied");
  const proposal = await createProposal(db, {
    organizationId: principal.organizationId,
    assigneeId: principal.userId,
    kind: input.kind,
    title,
    summary: input.summary,
    payload: input.payload,
    source: { type: SOURCE_TYPE[principal.via], id: null, label: principal.client ?? null },
    previewAs: principal,
  });
  await appendAudit(
    db,
    principal,
    {
      action: "proposal.create",
      target: { type: "proposal", id: proposal.id, label: proposal.title },
      metadata: { ai: true, kind: proposal.kind },
    },
    meta,
  );
  return proposal;
}

const DONE: AiProposalStatus[] = ["approved", "rejected", "applied", "failed"];

const listColumns = {
  id: aiProposal.id,
  kind: aiProposal.kind,
  title: aiProposal.title,
  summary: aiProposal.summary,
  status: aiProposal.status,
  sourceType: aiProposal.sourceType,
  sourceId: aiProposal.sourceId,
  sourceLabel: aiProposal.sourceLabel,
  result: aiProposal.result,
  error: aiProposal.error,
  createdAt: aiProposal.createdAt,
  decidedAt: aiProposal.decidedAt,
};

const mine = (principal: Principal) =>
  and(eq(aiProposal.organizationId, principal.organizationId), eq(aiProposal.assigneeId, principal.userId));

/** The caller's own proposals: `pending` (oldest first) or `done` (latest decision first). */
export async function listProposals(
  db: Database,
  principal: Principal,
  input: { status: "pending" | "done"; limit?: number },
) {
  assertWikiRead(principal);
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const pending = input.status === "pending";
  return db
    .select(listColumns)
    .from(aiProposal)
    .where(
      and(mine(principal), pending ? eq(aiProposal.status, "pending") : inArray(aiProposal.status, DONE)),
    )
    .orderBy(
      pending
        ? desc(aiProposal.createdAt)
        : desc(sql`coalesce(${aiProposal.decidedAt}, ${aiProposal.createdAt})`),
    )
    .limit(limit);
}

export async function countPending(db: Database, principal: Principal): Promise<number> {
  if (!hasScope(principal, "wiki:read")) return 0;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(aiProposal)
    .where(and(mine(principal), eq(aiProposal.status, "pending")));
  return row?.n ?? 0;
}

async function loadOwn(db: Database, principal: Principal, id: string): Promise<Proposal> {
  assertWikiRead(principal);
  const [row] = await db
    .select()
    .from(aiProposal)
    .where(and(eq(aiProposal.id, id), mine(principal)))
    .limit(1);
  // Someone else's proposal does not exist for the caller.
  if (!row) throw notFound("proposal");
  return row;
}

/** One of the caller's proposals. `outdated`: a pending page edit whose page changed since it was proposed. */
export async function getProposal(db: Database, principal: Principal, id: string) {
  const row = await loadOwn(db, principal, id);
  let outdated = false;
  if (row.status === "pending" && row.kind === "page.edit") {
    const [current] = await db
      .select({ version: page.version, deletedAt: page.deletedAt, content: page.content })
      .from(page)
      .where(and(eq(page.id, String(row.payload.pageId)), eq(page.organizationId, principal.organizationId)))
      .limit(1);
    const task = taskEditOf(row.payload.task);
    // A tick needs its own item only, so several on one page can be approved one after the other.
    outdated =
      !current ||
      current.deletedAt !== null ||
      (task
        ? tasksOf(current.content)[task.index]?.text !== task.text
        : current.version !== Number(row.payload.baseVersion));
  }
  return { ...row, outdated };
}

export type Decision = { decision: "approve" | "reject"; edits?: Json };

const messageOf = (error: unknown) =>
  error instanceof DomainError
    ? error.message
    : `Could not apply this: ${error instanceof Error ? error.message : String(error)}`;

/**
 * Approve or reject one's own pending proposal, in a browser session (an AI client must never approve
 * what an AI proposed). Approving applies it at once with the approver's principal; `edits` are merged
 * over the payload first (e.g. a corrected title or text).
 */
export async function decideProposal(
  db: Database,
  principal: Principal,
  id: string,
  input: Decision,
  meta?: RequestMeta,
): Promise<Proposal> {
  if (principal.via !== "session")
    throw forbidden("api.browser_only", "Approve or reject proposals in Octavo in your browser.");
  const row = await loadOwn(db, principal, id);
  if (row.status !== "pending")
    throw conflict("proposal.already_decided", "This proposal was already decided.", { status: row.status });
  const approve = input.decision === "approve";
  const [claimed] = await db
    .update(aiProposal)
    .set({ status: approve ? "approved" : "rejected", decidedBy: principal.userId, decidedAt: new Date() })
    .where(and(eq(aiProposal.id, id), eq(aiProposal.status, "pending")))
    .returning();
  if (!claimed) throw conflict("proposal.already_decided", "This proposal was already decided.");

  let final = claimed;
  if (approve) {
    const edits = input.edits && Object.keys(input.edits).length ? input.edits : undefined;
    const payload = { ...claimed.payload, ...edits };
    const apply = appliers.get(claimed.kind);
    // Shown in the page history as "via <source>", so AI-drafted content stays recognisable.
    const actor: Principal = { ...principal, client: claimed.sourceLabel?.trim() || "AI", aiDrafted: true };
    let update: Partial<Proposal>;
    try {
      if (!apply)
        throw invalid(
          "proposal.kind_unsupported",
          `Octavo cannot apply proposals of the kind "${claimed.kind}".`,
        );
      const result = await apply({ db, principal: actor, proposal: claimed, payload });
      update = { status: "applied", result: { ...result, ...(edits ? { edited: Object.keys(edits) } : {}) } };
    } catch (error) {
      update = {
        status: "failed",
        error: messageOf(error).slice(0, 2000),
        // The web app words the failure by its reason; `error` is the English text for everyone else.
        ...(error instanceof DomainError && error.reason
          ? { result: { reason: error.reason, ...error.details } }
          : {}),
      };
    }
    [final = claimed] = await db.update(aiProposal).set(update).where(eq(aiProposal.id, id)).returning();
  }

  await appendAudit(
    db,
    principal,
    {
      action: approve ? "proposal.approve" : "proposal.reject",
      target: { type: "proposal", id, label: final.title },
      metadata: {
        ai: true,
        kind: final.kind,
        status: final.status,
        source: { type: final.sourceType, id: final.sourceId, label: final.sourceLabel },
        ...(input.edits && approve ? { edited: Object.keys(input.edits) } : {}),
        ...(final.result ? { result: final.result } : {}),
        ...(final.error ? { error: final.error } : {}),
      },
    },
    meta,
  );
  return final;
}

// Built-in kinds -----------------------------------------------------------------------------------------

const str = (value: unknown, field: string, { optional = false } = {}): string | undefined => {
  if (value === undefined || value === null) {
    if (optional) return undefined;
    throw invalid("proposal.payload_invalid", `Missing "${field}".`);
  }
  if (typeof value !== "string") throw invalid("proposal.payload_invalid", `"${field}" must be text.`);
  return value;
};

/** Markdown as the editor would store it, so before/after compare like for like. */
const normalized = (markdown: string) => tiptapToMarkdown(markdownToTiptap(markdown));

/** `page.create`: `{ spaceId, parentId?, title, markdown }`. */
registerProposalPreview("page.create", async ({ db, principal, payload }) => {
  const spaceId = str(payload.spaceId, "spaceId") as string;
  const title = (str(payload.title, "title") as string).trim();
  const markdown = str(payload.markdown, "markdown") as string;
  const parentId = str(payload.parentId, "parentId", { optional: true }) ?? null;
  const access = await spaceAccessFor(db, principal, spaceId);
  if (!access?.level) throw notFound("space");
  if (!canEditPages(access.level, principal, access.space.kind)) {
    throw forbidden("page.create_not_allowed", `${principal.actorLabel} cannot create pages in this space.`);
  }
  let parentTitle: string | null = null;
  if (parentId) {
    const parent = await pageAccessFor(db, principal, parentId);
    if (!parent) throw notFound("page");
    if (parent.page.spaceId !== spaceId)
      throw invalid("page.parent_elsewhere", "The parent page is in another space.");
    if (parent.editBlocked)
      throw forbidden("page.child_not_allowed", `${principal.actorLabel} cannot add pages below this page.`);
    parentTitle = parent.page.title;
  }
  return {
    payload: { spaceId, parentId, title, markdown },
    preview: { spaceName: access.space.name, parentTitle, markdown: normalized(markdown) },
  };
});

registerProposalApplier("page.create", async ({ db, principal, payload }) => {
  const created = await createPage(db, principal, {
    spaceId: str(payload.spaceId, "spaceId") as string,
    parentId: str(payload.parentId, "parentId", { optional: true }) ?? null,
    title: str(payload.title, "title") as string,
    markdown: str(payload.markdown, "markdown") as string,
  });
  return { pageId: created.id, title: created.title };
});

function contentEditOf(value: unknown): ContentEdit {
  if (!value || typeof value !== "object")
    throw invalid("proposal.payload_invalid", '"edit" must be an object.');
  const v = value as Json;
  const mode = v.mode as ContentEdit["mode"];
  if (!EDIT_MODES.includes(mode))
    throw invalid("proposal.payload_invalid", `"edit.mode" must be one of ${EDIT_MODES.join(", ")}.`);
  const section = str(v.section, "edit.section", { optional: !needsSection(mode) });
  return { mode, markdown: str(v.markdown, "edit.markdown") as string, section };
}

type TaskEdit = { index: number; text: string; done: boolean };

function taskEditOf(value: unknown): TaskEdit | undefined {
  if (value === undefined) return undefined;
  const v = (value ?? {}) as Json;
  if (!Number.isInteger(v.index) || typeof v.text !== "string" || typeof v.done !== "boolean")
    throw invalid("proposal.payload_invalid", '"task" must be { index, text, done }.');
  return { index: v.index as number, text: v.text, done: v.done };
}

/**
 * `page.edit`: `{ pageId, baseVersion, title?, markdown }` (the whole new text),
 * `{ pageId, baseVersion, title?, edit: ContentEdit }` (one section) or
 * `{ pageId, baseVersion, task: { index, text, done } }` (one checklist item). Preview: before/after Markdown.
 */
registerProposalPreview("page.edit", async ({ db, principal, payload }) => {
  const pageId = str(payload.pageId, "pageId") as string;
  const current = await getPage(db, principal, pageId);
  if (!current.canEdit)
    throw forbidden("page.edit_not_allowed", `${principal.actorLabel} cannot edit this page.`);
  const baseVersion = payload.baseVersion === undefined ? current.version : Number(payload.baseVersion);
  if (!Number.isInteger(baseVersion))
    throw invalid("proposal.payload_invalid", '"baseVersion" must be a page version.');
  const title = str(payload.title, "title", { optional: true })?.trim();
  const markdown = str(payload.markdown, "markdown", { optional: true });
  const edit = payload.edit === undefined ? undefined : contentEditOf(payload.edit);
  const task = taskEditOf(payload.task);
  if ([markdown, edit, task].filter((given) => given !== undefined).length !== 1)
    throw invalid("proposal.payload_invalid", 'Give either "markdown", "edit" or "task".');
  if (baseVersion !== current.version) {
    throw conflict(
      "proposal.base_outdated",
      "The page changed since it was read. Read it again and propose the edit on the new version.",
    );
  }
  let after: string;
  if (task) {
    if (tasksOf(current.content)[task.index]?.text !== task.text) {
      throw conflict(
        "task.changed",
        "The checklist changed in the meantime. Load it again and pick the task there.",
      );
    }
    after = tiptapToMarkdown(withTaskDone(current.content, task.index, task.done));
  } else if (markdown !== undefined) {
    after = normalized(
      (await resolveWikiLinks(db, principal, markdown, { spaceId: current.spaceId })).markdown,
    );
  } else {
    const e = edit as ContentEdit;
    const resolved = await resolveWikiLinks(db, principal, e.markdown, { spaceId: current.spaceId });
    after = tiptapToMarkdown(applyContentEdit(current.content, { ...e, markdown: resolved.markdown }));
  }
  return {
    payload: {
      pageId,
      baseVersion,
      ...(title ? { title } : {}),
      ...(task ? { task } : markdown !== undefined ? { markdown } : { edit }),
    },
    preview: {
      pageTitle: current.title,
      spaceName: current.space.name,
      titleBefore: current.title,
      titleAfter: title || current.title,
      before: current.contentMarkdown,
      after,
    },
  };
});

registerProposalApplier("page.edit", async ({ db, principal, payload }) => {
  const pageId = str(payload.pageId, "pageId") as string;
  const baseVersion = Number(payload.baseVersion);
  const current = await getPage(db, principal, pageId);
  const task = taskEditOf(payload.task);
  if (task) {
    const { version } = await setTaskDone(db, principal, { pageId, ...task });
    return { pageId, version, title: current.title };
  }
  if (current.version !== baseVersion) {
    throw conflict(
      "proposal.base_outdated",
      `The page was changed after this edit was proposed (version ${baseVersion}, now ${current.version}). Reject it and ask for a new proposal.`,
      { baseVersion, currentVersion: current.version },
    );
  }
  const title = str(payload.title, "title", { optional: true })?.trim() || undefined;
  const markdown = str(payload.markdown, "markdown", { optional: true });
  const updated =
    markdown !== undefined
      ? await updatePage(db, principal, pageId, {
          version: baseVersion,
          markdown,
          ...(title ? { title } : {}),
        })
      : await editPage(db, principal, pageId, {
          ...contentEditOf(payload.edit),
          version: baseVersion,
          ...(title ? { title } : {}),
        });
  return { pageId, version: updated.version, title: updated.title };
});
