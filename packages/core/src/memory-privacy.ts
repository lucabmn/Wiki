import type { Database } from "@octavo/db";
import {
  auditLog,
  inboxNotice,
  memberSettings,
  organization,
  page,
  pageLink,
  pageVersion,
  searchJob,
  space,
  user,
  workspaceSettings,
} from "@octavo/db/schema";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { assert, canManageWorkspace, readablePageCondition } from "./access.ts";
import { appendAudit, type RequestMeta } from "./audit.ts";
import { invalid } from "./errors.ts";
import { queueBlobDeletion, storageKeysOf } from "./files/cleanup.ts";
import { enqueue, registerJobHandler } from "./jobs/queue.ts";
import { tiptapToMarkdown } from "./markdown.ts";
import { deriveTitle, type ImportFormat, parseMemoryImport } from "./memory-import.ts";
import type { MemoryKind } from "./memory-kinds.ts";
import {
  ERASE_ALL_CONFIRMATION,
  MAX_IMPORT_CHARS,
  MAX_IMPORT_ENTRIES,
  MAX_IMPORT_ENTRY_CHARS,
  MEMORY_ACCESS_ACTIONS,
  MEMORY_EXPORT_SCHEMA_VERSION,
  MEMORY_RETENTION_JOB,
  MEMORY_RETENTION_MAX_MONTHS,
  MEMORY_TRASH_DAYS,
  type MemoryAccessAction,
  normalizeTags,
} from "./memory-options.ts";
import { getMemorySettings, type MemorySettings, myMemories, similarMemories } from "./memory.ts";
import { MEMORY_ACTIVITY_NOTICE, MEMORY_RETENTION_NOTICE, type MemoryRetentionData } from "./notices.ts";
import { createPage } from "./pages.ts";
import type { Principal } from "./principal.ts";
import { redactMemoryWrite } from "./secrets.ts";
import { ensurePersonalSpace } from "./spaces.ts";
import { titleKey } from "./wikilinks.ts";

/*
 * What the person can do about what AI remembered: see changes as they happen, export, erase, retention,
 * an access log, and import from other assistants. Everything here is for the person themselves in the app
 * (a browser session); admins and AI clients never reach another person's memory through it.
 */

const sessionOnly = (principal: Principal, what: string) =>
  assert(principal.via === "session", "api.browser_only", `${what} in Octavo in your browser.`);

/** Every memory entry of the caller, in the trash too. Needs `space` joined. */
const allMyMemories = (principal: Principal): SQL =>
  and(
    eq(page.organizationId, principal.organizationId),
    eq(page.isMemory, true),
    eq(space.kind, "personal"),
    eq(space.ownerId, principal.userId),
  ) as SQL;

// Change signal -------------------------------------------------------------------------------------------

export type MemoryVersion = {
  /** Changes whenever an entry is created, changed (also kind, pin, tags, AI reads), trashed, restored or deleted. */
  version: string;
  /** Live entries and entries in the trash. */
  count: number;
  trashed: number;
  changedAt: Date | null;
  /** The most recently changed entry. */
  latestId: string | null;
};

/**
 * A cheap fingerprint of the caller's memory for a live screen: one query over the private space's memory
 * rows (index on space and `changed_at`). Poll it while the screen is visible and refetch the list only when
 * `version` changes.
 */
export async function memoryVersion(db: Database, principal: Principal): Promise<MemoryVersion> {
  sessionOnly(principal, "Watch your memory");
  const [row] = await db
    .select({
      count: sql<number>`count(*) filter (where ${page.deletedAt} is null)`.mapWith(Number),
      trashed: sql<number>`count(*) filter (where ${page.deletedAt} is not null)`.mapWith(Number),
      changedAt: sql<string | null>`max(${page.changedAt})`,
      latestId: sql<
        string | null
      >`(array_agg(${page.id} order by ${page.changedAt} desc, ${page.id} desc))[1]`,
    })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(allMyMemories(principal));
  const changedAt = row?.changedAt ? new Date(row.changedAt) : null;
  const count = row?.count ?? 0;
  const trashed = row?.trashed ?? 0;
  const latestId = row?.latestId ?? null;
  // Microseconds of `changed_at` matter: two changes within one millisecond must differ.
  return {
    version: `${count}.${trashed}.${row?.changedAt ?? "0"}.${latestId ?? ""}`,
    count,
    trashed,
    changedAt,
    latestId,
  };
}

// Export ------------------------------------------------------------------------------------------------

export type MemoryExportEntry = {
  id: string;
  title: string;
  kind: MemoryKind | null;
  tags: string[];
  pinned: boolean;
  hiddenFromAi: boolean;
  /** Markdown. */
  content: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
  inTrash: boolean;
  deletedAt: string | null;
  /** The client that created / last changed it ("Claude", "Import"); null: written in the app. */
  createdVia: string | null;
  updatedVia: string | null;
  /** The last AI client that wrote it, and when; kept when the person edits it later. */
  aiEditedVia: string | null;
  aiEditedAt: string | null;
  /** How often and when an AI client last read it in full. */
  readCount: number;
  lastReadAt: string | null;
  /** Pages it links to (those the person can open). */
  links: Array<{ id: string; title: string }>;
  /** Earlier states kept in the version history, oldest first. */
  versions: Array<{ version: number; title: string; createdAt: string; via: string | null; content: string }>;
  /**
   * Only on items that continue a very long version history so each part stays small: same id and fields,
   * empty `content` and `links`, the next `versions`. Merge them into the entry with the same id.
   */
  continued?: true;
};

export type MemoryExportDocument = {
  schema: "octavo.memory-export";
  schemaVersion: number;
  exportedAt: string;
  workspace: { id: string; name: string };
  person: { id: string; name: string; email: string };
  settings: MemorySettings;
  /** A large export comes in parts, each a complete document; usually 1 of 1. */
  part: number;
  parts: number;
  entries: MemoryExportEntry[];
};

export type MemoryExportFormat = "json" | "markdown";

export type MemoryExport = {
  format: MemoryExportFormat;
  filename: string;
  mimeType: string;
  content: string;
  part: number;
  parts: number;
  /** Entries in this part, and in the whole export. */
  entries: number;
  totalEntries: number;
};

/**
 * Below Vercel's 4.5 MB response limit with room for the envelope. A realistic memory (hundreds of entries
 * of a few hundred words) fits in one part; larger ones are split into complete documents.
 */
export const MAX_EXPORT_PART_BYTES = 3_000_000;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

async function exportEntries(db: Database, principal: Principal): Promise<MemoryExportEntry[]> {
  const rows = await db
    .select({
      id: page.id,
      title: page.title,
      kind: page.memoryKind,
      tags: page.memoryTags,
      pinned: page.memoryPinned,
      hiddenFromAi: page.hiddenFromAi,
      content: page.contentMarkdown,
      createdAt: page.createdAt,
      updatedAt: page.updatedAt,
      expiresAt: page.expiresAt,
      deletedAt: page.deletedAt,
      createdVia: page.createdVia,
      updatedVia: page.updatedVia,
      aiEditedVia: page.aiEditedVia,
      aiEditedAt: page.aiEditedAt,
      readCount: page.memoryReadCount,
      lastReadAt: page.memoryReadAt,
    })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(allMyMemories(principal))
    .orderBy(asc(page.createdAt), asc(page.id));
  const ids = rows.map((r) => r.id);
  const links = new Map<string, Array<{ id: string; title: string }>>();
  const versions = new Map<string, MemoryExportEntry["versions"]>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const linked = await db
      .select({ source: pageLink.sourcePageId, id: page.id, title: page.title })
      .from(pageLink)
      .innerJoin(page, eq(page.id, pageLink.targetPageId))
      .innerJoin(space, eq(space.id, page.spaceId))
      .where(
        and(inArray(pageLink.sourcePageId, chunk), isNull(page.deletedAt), readablePageCondition(principal)),
      )
      .orderBy(asc(page.title));
    for (const l of linked)
      links.set(l.source, [...(links.get(l.source) ?? []), { id: l.id, title: l.title }]);
    const history = await db
      .select({
        pageId: pageVersion.pageId,
        version: pageVersion.version,
        title: pageVersion.title,
        content: pageVersion.content,
        via: pageVersion.via,
        createdAt: pageVersion.createdAt,
      })
      .from(pageVersion)
      .where(inArray(pageVersion.pageId, chunk))
      .orderBy(asc(pageVersion.createdAt));
    for (const v of history) {
      versions.set(v.pageId, [
        ...(versions.get(v.pageId) ?? []),
        {
          version: v.version,
          title: v.title,
          createdAt: v.createdAt.toISOString(),
          via: v.via,
          content: tiptapToMarkdown(v.content),
        },
      ]);
    }
  }
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    kind: r.kind,
    tags: r.tags,
    pinned: r.pinned,
    hiddenFromAi: r.hiddenFromAi,
    content: r.content,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    expiresAt: iso(r.expiresAt),
    inTrash: r.deletedAt !== null,
    deletedAt: iso(r.deletedAt),
    createdVia: r.createdVia,
    updatedVia: r.updatedVia,
    aiEditedVia: r.aiEditedVia,
    aiEditedAt: iso(r.aiEditedAt),
    readCount: r.readCount,
    lastReadAt: iso(r.lastReadAt),
    links: links.get(r.id) ?? [],
    versions: versions.get(r.id) ?? [],
  }));
}

/** Room in a part for everything but the entries (header, person, settings, the API envelope). */
const PART_ENVELOPE_BYTES = 64_000;
const ENTRY_BUDGET = MAX_EXPORT_PART_BYTES - PART_ENVELOPE_BYTES;

/**
 * What a value adds to the response: pretty-printed at its depth in the document, and that text escaped
 * once more as the `content` string of the JSON response (quotes and newlines double, control characters
 * grow sixfold). Markdown parts are smaller than JSON ones: they leave the versions out and escape nothing.
 */
const responseBytes = (value: unknown, depth: number) =>
  Buffer.byteLength(
    JSON.stringify(JSON.stringify(value, null, 2).replace(/\n/g, `\n${" ".repeat(depth * 2)}`)),
  ) +
  depth * 2 +
  4;

/** Cuts a text so that it adds at most `maxBytes` to the response, with a marker saying so. */
function cutText(text: string, maxBytes: number): string {
  const size = (s: string) => Buffer.byteLength(JSON.stringify(JSON.stringify(s)));
  if (size(text) <= maxBytes) return text;
  const marker = (n: number) =>
    `\n\n[Cut for the export: ${n.toLocaleString("en")} more characters. The full text is in Octavo.]`;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (size(text.slice(0, mid) + marker(text.length - mid)) <= maxBytes) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo) + marker(text.length - lo);
}

/**
 * An entry as one or more items that each fit a part. An entry with a long version history continues in
 * items marked `continued` (same id, no content, more versions). Texts too large for a part on their own are
 * cut with a marker; with the size limits on pages that does not happen in practice.
 */
function fragmentsOf(entry: MemoryExportEntry): Array<{ entry: MemoryExportEntry; bytes: number }> {
  const whole = responseBytes(entry, 2);
  if (whole <= ENTRY_BUDGET) return [{ entry, bytes: whole }];
  const half = Math.floor(ENTRY_BUDGET / 2) - 4_000;
  const fit = (e: MemoryExportEntry) => {
    const bytes = responseBytes(e, 2);
    if (bytes <= ENTRY_BUDGET) return { entry: e, bytes };
    const cut = {
      ...e,
      content: cutText(e.content, half),
      versions: e.versions.map((v) => ({ ...v, content: cutText(v.content, half) })),
    };
    return { entry: cut, bytes: responseBytes(cut, 2) };
  };
  const out: Array<{ entry: MemoryExportEntry; bytes: number }> = [];
  let current = fit({ ...entry, versions: [] });
  for (const version of entry.versions) {
    const add = responseBytes(version, 4);
    if (current.bytes + add <= ENTRY_BUDGET) {
      current = {
        entry: { ...current.entry, versions: [...current.entry.versions, version] },
        bytes: current.bytes + add,
      };
      continue;
    }
    out.push(current);
    current = fit({ ...entry, content: "", links: [], continued: true, versions: [version] });
  }
  out.push(current);
  return out;
}

/** Entries split into parts that each stay below `MAX_EXPORT_PART_BYTES` of response. */
function splitParts(entries: MemoryExportEntry[]): MemoryExportEntry[][] {
  const parts: MemoryExportEntry[][] = [[]];
  let size = 0;
  for (const { entry, bytes } of entries.flatMap(fragmentsOf)) {
    const current = parts.at(-1) as MemoryExportEntry[];
    if (current.length && size + bytes > ENTRY_BUDGET) {
      parts.push([entry]);
      size = bytes;
    } else {
      current.push(entry);
      size += bytes;
    }
  }
  return parts;
}

const day = (value: string | null) => (value ? value.slice(0, 10) : "");

/** The same export for people: one section per entry, with what Octavo knows about where it came from. */
export function renderMemoryExportMarkdown(doc: MemoryExportDocument): string {
  // Items that only continue a version history add nothing here: versions are in the JSON export.
  const entries = doc.entries.filter((e) => !e.continued);
  const trashed = entries.filter((e) => e.inTrash).length;
  const lines = [
    "# AI memory export",
    "",
    `Exported ${doc.exportedAt} for ${doc.person.name} (${doc.person.email}) in ${doc.workspace.name}. ` +
      `${entries.length} ${entries.length === 1 ? "entry" : "entries"}${trashed ? `, ${trashed} of them in the trash` : ""}` +
      `${doc.parts > 1 ? `. Part ${doc.part} of ${doc.parts}` : ""}. Schema version ${doc.schemaVersion}.`,
    "",
  ];
  for (const e of entries) {
    const flags = [
      e.kind ? `Kind: ${e.kind}` : "",
      e.tags.length ? `Tags: ${e.tags.join(", ")}` : "",
      e.pinned ? "Pinned" : "",
      e.hiddenFromAi ? "Hidden from AI" : "",
      e.inTrash ? `In the trash since ${day(e.deletedAt)}` : "",
      e.expiresAt ? `Expires ${day(e.expiresAt)}` : "",
    ].filter(Boolean);
    const origin = [
      `Created ${day(e.createdAt)}${e.createdVia ? ` via ${e.createdVia}` : " in Octavo"}`,
      `updated ${day(e.updatedAt)}${e.updatedVia ? ` via ${e.updatedVia}` : " in Octavo"}`,
      e.aiEditedVia ? `last AI change ${day(e.aiEditedAt)} via ${e.aiEditedVia}` : "",
      e.readCount
        ? `read by AI ${e.readCount} ${e.readCount === 1 ? "time" : "times"}, last ${day(e.lastReadAt)}`
        : "",
    ].filter(Boolean);
    lines.push(
      `## ${e.title.trim() || "Untitled"}`,
      "",
      ...(flags.length ? [`- ${flags.join(" · ")}`] : []),
      `- ${origin.join(" · ")}`,
      ...(e.links.length ? [`- Links: ${e.links.map((l) => l.title || l.id).join(", ")}`] : []),
      ...(e.versions.length ? [`- Earlier versions: ${e.versions.length} (in the JSON export)`] : []),
      `- id: ${e.id}`,
      "",
      e.content.trim() || "_(empty)_",
      "",
      "---",
      "",
    );
  }
  return lines.join("\n");
}

/**
 * Everything AI remembered about the caller (GDPR Art. 15 and 20): every entry with all its fields, its
 * links and earlier versions, entries in the trash marked. JSON (machine-readable, versioned schema) or
 * Markdown. Only the person, in the app.
 */
export async function exportMemory(
  db: Database,
  principal: Principal,
  input: { format?: MemoryExportFormat; part?: number } = {},
): Promise<MemoryExport> {
  sessionOnly(principal, "Export your memory");
  const format = input.format ?? "json";
  const [who] = await db
    .select({ name: user.name, email: user.email, workspace: organization.name })
    .from(user)
    .innerJoin(organization, eq(organization.id, principal.organizationId))
    .where(eq(user.id, principal.userId))
    .limit(1);
  const entries = await exportEntries(db, principal);
  const parts = splitParts(entries);
  const part = Math.min(Math.max(Math.trunc(input.part ?? 1), 1), parts.length);
  const exportedAt = new Date().toISOString();
  const doc: MemoryExportDocument = {
    schema: "octavo.memory-export",
    schemaVersion: MEMORY_EXPORT_SCHEMA_VERSION,
    exportedAt,
    workspace: { id: principal.organizationId, name: who?.workspace ?? "" },
    person: { id: principal.userId, name: who?.name ?? "", email: who?.email ?? "" },
    settings: await getMemorySettings(db, principal),
    part,
    parts: parts.length,
    entries: parts[part - 1] ?? [],
  };
  const suffix = parts.length > 1 ? `-part-${part}-of-${parts.length}` : "";
  const name = `octavo-ai-memory-${exportedAt.slice(0, 10)}${suffix}`;
  return {
    format,
    filename: `${name}.${format === "json" ? "json" : "md"}`,
    mimeType: format === "json" ? "application/json" : "text/markdown",
    content: format === "json" ? JSON.stringify(doc, null, 2) : renderMemoryExportMarkdown(doc),
    part,
    parts: parts.length,
    entries: doc.entries.filter((e) => !e.continued).length,
    totalEntries: entries.length,
  };
}

// Erase and purge ---------------------------------------------------------------------------------------

/**
 * Deletes memory pages for good, with everything derived from them: versions, links (both ways), search
 * chunks and queued indexing, comments, favourites, recent views and file rows go by foreign key cascade;
 * stored file bytes are queued for deletion. Pages nested below a deleted entry that are not deleted with it
 * (notes, other entries, also ones in the trash) stay and move to the top level of the private space.
 * `select` picks the ids inside the transaction, so nothing changed in between is deleted by mistake.
 */
async function purgeMemoryPages(
  db: Database,
  organizationId: string,
  select: (tx: Database) => Promise<string[]>,
  alsoInTransaction?: (tx: Database) => Promise<void>,
): Promise<{ deleted: number; keptNotes: number }> {
  const { blobs, ...result } = await db.transaction(async (txn) => {
    const tx = txn as unknown as Database;
    const ids = await select(tx);
    const blobs = ids.length ? await storageKeysOf(tx, ids) : [];
    const kept = ids.length
      ? await tx
          .update(page)
          .set({ parentId: null, updatedAt: sql`${page.updatedAt}` })
          .where(and(inArray(page.parentId, ids), notInArray(page.id, ids)))
          .returning({ id: page.id })
      : [];
    const deleted = ids.length
      ? await tx.delete(page).where(inArray(page.id, ids)).returning({ id: page.id })
      : [];
    await alsoInTransaction?.(tx);
    return { deleted: deleted.length, keptNotes: kept.length, blobs };
  });
  if (blobs.length) await queueBlobDeletion(db, organizationId, blobs);
  return result;
}

export type EraseAllResult = { deleted: number; keptNotes: number };

/**
 * Erases everything AI remembered about the caller (GDPR Art. 17): every memory entry, in the trash too,
 * with versions, links, search index rows, files and the memory notices in their Inbox, in one transaction.
 * `confirm` must be `ERASE_ALL_CONFIRMATION`. One audit entry stays, with the number only. Earlier audit rows
 * of AI calls stay too: they hold time, client, action and counts, never memory content.
 */
export async function eraseAllMemory(
  db: Database,
  principal: Principal,
  input: { confirm: string },
  meta?: RequestMeta,
): Promise<EraseAllResult> {
  sessionOnly(principal, "Erase your memory");
  if (input.confirm !== ERASE_ALL_CONFIRMATION) {
    throw invalid("memory.erase_confirmation", `Type "${ERASE_ALL_CONFIRMATION}" to confirm.`, {
      phrase: ERASE_ALL_CONFIRMATION,
    });
  }
  const result = await purgeMemoryPages(
    db,
    principal.organizationId,
    async (tx) =>
      (
        await tx
          .select({ id: page.id })
          .from(page)
          .innerJoin(space, eq(space.id, page.spaceId))
          .where(allMyMemories(principal))
      ).map((r) => r.id),
    async (tx) => {
      await tx
        .delete(inboxNotice)
        .where(
          and(
            eq(inboxNotice.organizationId, principal.organizationId),
            eq(inboxNotice.userId, principal.userId),
            inArray(inboxNotice.kind, [MEMORY_ACTIVITY_NOTICE, MEMORY_RETENTION_NOTICE]),
          ),
        );
    },
  );
  await appendAudit(
    db,
    principal,
    { action: "memory.erase_all", metadata: { entries: result.deleted } },
    meta,
  );
  return result;
}

// Retention ---------------------------------------------------------------------------------------------

const RETENTION_BATCH = 2_000;
const DAY_MS = 86_400_000;

const pageCol = (name: string) => sql`${page}.${sql.identifier(name)}`;

/** The workspace cap of the outer `page` row's workspace. */
const CURRENT_CAP = sql`(select ws.memory_retention_max_months from ${workspaceSettings} ws where ws.organization_id = ${pageCol("organization_id")})`;

/**
 * True when the outer `page` row (a memory entry) is due at `at`: past its own expiry, or neither changed
 * nor read by AI for its owner's months, capped by `cap` (pinned entries only by the cap). The same rule as
 * `memoryExpiredSql`, for every owner at once.
 */
function memoryDueSql(at: SQL, cap: SQL): SQL<boolean> {
  const personal = sql`(select ms.memory_retention_months from ${memberSettings} ms join ${space} s on s.owner_id = ms.user_id where s.id = ${pageCol("space_id")} and ms.organization_id = ${pageCol("organization_id")})`;
  const months = sql`case when ${pageCol("memory_pinned")} then ${cap} else least(${personal}, ${cap}) end`;
  return sql<boolean>`(coalesce(${pageCol("expires_at")} <= ${at}, false) or coalesce(greatest(${pageCol("updated_at")}, ${pageCol("memory_read_at")}) < ${at} - make_interval(months => ${months}), false))`;
}

/** Live memory entries in private spaces. */
const liveMemory = (organizationId?: string) =>
  and(
    organizationId ? eq(page.organizationId, organizationId) : undefined,
    eq(page.isMemory, true),
    isNull(page.deletedAt),
    sql`${pageCol("space_id")} in (select s.id from ${space} s where s.kind = 'personal')`,
  ) as SQL;

const bump = (map: Map<string, number>, key: string, by = 1) => map.set(key, (map.get(key) ?? 0) + by);

/**
 * Moves memory entries past their time to the trash (their own `expires_at`, or retention: neither changed
 * nor read by AI for the person's months, capped by the workspace's; pinned entries only by the cap), and
 * deletes memory entries that have been in the trash for `MEMORY_TRASH_DAYS` days for good. AI clients
 * stop seeing such entries the moment they are due (`memoryExpiredSql`); this makes it physical. Each
 * workspace's audit log gets the counts.
 */
export async function runMemoryRetention(
  db: Database,
  now: Date = new Date(),
): Promise<{ trashed: number; purged: number }> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const due = and(liveMemory(), memoryDueSql(at, CURRENT_CAP)) as SQL;
  const candidates = await db.select({ id: page.id }).from(page).where(due).limit(RETENTION_BATCH);
  const trashedByOrg = new Map<string, number>();
  const peopleByOrg = new Map<string, Set<string>>();
  if (candidates.length) {
    await db.transaction(async (txn) => {
      const tx = txn as unknown as Database;
      // Checked again here: an entry the person changed, pinned or restored meanwhile stays.
      const trashed = await tx
        .update(page)
        .set({ deletedAt: now })
        .where(
          and(
            inArray(
              page.id,
              candidates.map((c) => c.id),
            ),
            due,
          ),
        )
        .returning({ id: page.id, organizationId: page.organizationId });
      const ids = trashed.map((r) => r.id);
      if (!ids.length) return;
      for (const r of trashed) bump(trashedByOrg, r.organizationId);
      const owners = await tx
        .select({ organizationId: space.organizationId, ownerId: space.ownerId })
        .from(page)
        .innerJoin(space, eq(space.id, page.spaceId))
        .where(inArray(page.id, ids));
      for (const o of owners) {
        if (!o.ownerId) continue;
        peopleByOrg.set(o.organizationId, (peopleByOrg.get(o.organizationId) ?? new Set()).add(o.ownerId));
      }
      // Everything nested below stays where the person sees it, without counting as a change.
      await tx
        .update(page)
        .set({ parentId: null, updatedAt: sql`${page.updatedAt}` })
        .where(and(inArray(page.parentId, ids), isNull(page.deletedAt)));
      await tx.delete(searchJob).where(inArray(searchJob.pageId, ids));
    });
  }

  const cutoff = new Date(now.getTime() - MEMORY_TRASH_DAYS * DAY_MS);
  const expiredTrash = (ids?: string[]) =>
    and(
      ids ? inArray(page.id, ids) : undefined,
      eq(page.isMemory, true),
      isNotNull(page.deletedAt),
      lt(page.deletedAt, cutoff),
    );
  const old = await db
    .select({ id: page.id, organizationId: page.organizationId })
    .from(page)
    .where(expiredTrash())
    .limit(RETENTION_BATCH);
  const purgedByOrg = new Map<string, number>();
  const byOrg = new Map<string, string[]>();
  for (const r of old) byOrg.set(r.organizationId, [...(byOrg.get(r.organizationId) ?? []), r.id]);
  for (const [organizationId, ids] of byOrg) {
    // Selected again inside the transaction: an entry restored meanwhile is not deleted.
    const { deleted } = await purgeMemoryPages(db, organizationId, async (tx) =>
      (await tx.select({ id: page.id }).from(page).where(expiredTrash(ids))).map((r) => r.id),
    );
    bump(purgedByOrg, organizationId, deleted);
  }

  for (const organizationId of new Set([...trashedByOrg.keys(), ...purgedByOrg.keys()])) {
    const trashed = trashedByOrg.get(organizationId) ?? 0;
    const purged = purgedByOrg.get(organizationId) ?? 0;
    if (!trashed && !purged) continue;
    // Counts only: never whose entries or what they were about.
    await appendAudit(
      db,
      null,
      {
        action: "memory.retention",
        metadata: { trashed, purged, people: peopleByOrg.get(organizationId)?.size ?? 0 },
      },
      {},
      organizationId,
    );
  }
  let trashed = 0;
  let purged = 0;
  for (const n of trashedByOrg.values()) trashed += n;
  for (const n of purgedByOrg.values()) purged += n;
  return { trashed, purged };
}

export { MEMORY_RETENTION_JOB };

/** Runs daily at this UTC hour. */
const RETENTION_HOUR = 3;

const nextRun = (from: Date) => {
  const next = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), RETENTION_HOUR),
  );
  return next.getTime() > from.getTime() ? next : new Date(next.getTime() + DAY_MS);
};

/**
 * Queues the next daily run. The key names the day, so the run that is going on does not swallow its
 * successor (a job's own dedupe key stays taken until it finishes).
 */
export async function scheduleMemoryRetention(db: Database, from: Date = new Date()): Promise<void> {
  const runAt = nextRun(from);
  await enqueue(db, {
    kind: MEMORY_RETENTION_JOB,
    runAt,
    dedupeKey: `${MEMORY_RETENTION_JOB}:${runAt.toISOString().slice(0, 10)}`,
    maxAttempts: 3,
  });
}

/** The job: one retention run, then the next day's run is queued, also when this one failed. */
export async function memoryRetentionJob(
  db: Database,
  run: (db: Database) => Promise<{ trashed: number; purged: number }> = runMemoryRetention,
): Promise<void> {
  try {
    // A batch at a time; what is left runs the next day (AI clients already no longer see it).
    const result = await run(db);
    if (result.trashed || result.purged) console.info("[octavo] memory retention", result);
  } finally {
    await scheduleMemoryRetention(db);
  }
}

registerJobHandler(MEMORY_RETENTION_JOB, (_payload, { db }) => memoryRetentionJob(db));

// Lowering the workspace cap ----------------------------------------------------------------------------

export type RetentionCapImpact = {
  /** People with entries that the new cap makes due. */
  people: number;
  /** Entries that the new cap makes due (not counting those already due). */
  entries: number;
  /** The earliest day those entries are deleted for good (`YYYY-MM-DD`); until then they can be restored. */
  deleteOn: string;
};

/** The earliest day an entry that becomes due now is deleted: trashed at once at the earliest, plus the trash days. */
const deleteDayFor = (now: Date) =>
  new Date(now.getTime() + MEMORY_TRASH_DAYS * DAY_MS).toISOString().slice(0, 10);

/** Per person, the entries a new cap of `months` makes due that are not due under the current settings. */
async function newlyDueByPerson(
  db: Database,
  organizationId: string,
  months: number | null,
  now: Date,
): Promise<Map<string, number>> {
  const byPerson = new Map<string, number>();
  if (months === null) return byPerson;
  const at = sql`${now.toISOString()}::timestamptz`;
  const rows = await db
    .select({ ownerId: space.ownerId, n: sql<number>`count(*)::int` })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(
      and(
        liveMemory(organizationId),
        memoryDueSql(at, sql`${months}::int`),
        sql`not ${memoryDueSql(at, CURRENT_CAP)}`,
      ),
    )
    .groupBy(space.ownerId);
  for (const r of rows) if (r.ownerId) byPerson.set(r.ownerId, r.n);
  return byPerson;
}

/**
 * What setting the workspace cap to `months` would do, without changing anything: how many people and
 * entries it makes due (numbers only), for a warning before saving. Workspace admins only.
 */
export async function previewRetentionCap(
  db: Database,
  principal: Principal,
  input: { memoryRetentionMaxMonths: number | null },
  now: Date = new Date(),
): Promise<RetentionCapImpact> {
  assert(
    canManageWorkspace(principal),
    "access.admin_only",
    "Only workspace admins can change workspace settings.",
  );
  const months = input.memoryRetentionMaxMonths;
  if (months !== null && !(MEMORY_RETENTION_MAX_MONTHS as readonly number[]).includes(months)) {
    throw invalid(
      "memory.retention_cap_invalid",
      `Retention must be one of ${MEMORY_RETENTION_MAX_MONTHS.join(", ")} months, or none.`,
      { months: MEMORY_RETENTION_MAX_MONTHS },
    );
  }
  const byPerson = await newlyDueByPerson(db, principal.organizationId, months, now);
  let entries = 0;
  for (const n of byPerson.values()) entries += n;
  return { people: byPerson.size, entries, deleteOn: deleteDayFor(now) };
}

/**
 * Call before a new cap is saved: counts per person what it makes due. `notifyRetentionCap` then tells each
 * of them in their Inbox (one notice, counts and the date only).
 */
export const retentionCapChanges = (
  db: Database,
  organizationId: string,
  months: number | null,
  now = new Date(),
) => newlyDueByPerson(db, organizationId, months, now);

export async function notifyRetentionCap(
  db: Database,
  organizationId: string,
  byPerson: Map<string, number>,
  months: number,
  now: Date = new Date(),
): Promise<void> {
  if (!byPerson.size) return;
  const day = now.toISOString().slice(0, 10);
  const deleteOn = deleteDayFor(now);
  await db
    .insert(inboxNotice)
    .values(
      [...byPerson].map(([userId, entries]) => ({
        organizationId,
        userId,
        kind: MEMORY_RETENTION_NOTICE,
        key: `${MEMORY_RETENTION_NOTICE}:${day}`,
        count: entries,
        data: { entries, months, deleteOn } satisfies MemoryRetentionData,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .onConflictDoUpdate({
      target: [inboxNotice.organizationId, inboxNotice.userId, inboxNotice.key],
      set: {
        count: sql`excluded.count`,
        data: sql`excluded.data`,
        readAt: null,
        updatedAt: now,
      },
    });
}

// Access log --------------------------------------------------------------------------------------------

export type MemoryAccessEntry = {
  id: string;
  at: Date;
  /** The AI client ("Claude", an API key's name); null for the person's own actions (import, erase). */
  client: string | null;
  action: MemoryAccessAction | "erase_all";
  /** Entries read, found or written, when the call says. */
  count: number | null;
  /** `ok`, or why it failed (`memory_off_person`, `not_found`, …). */
  outcome: string;
};

/** Memory tools: every call touches the memory. Other tools count when they touched private notes. */
const MEMORY_TOOLS = ["ai.recall", "ai.remember", "ai.forget"];
const NOTE_TOOLS = [
  "ai.fetch",
  "ai.search",
  "ai.page_create",
  "ai.page_update",
  "ai.list_pages",
  "ai.recent_changes",
  "ai.list_tasks",
  "ai.complete_task",
];
const PERSON_ACTIONS = ["memory.import", "memory.erase_all"];

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

function accessEntryOf(row: typeof auditLog.$inferSelect): MemoryAccessEntry {
  const m = row.metadata;
  const client =
    row.actorType === "user" ? null : typeof m.client === "string" && m.client ? m.client : row.actorLabel;
  const base = {
    id: row.id,
    at: row.createdAt,
    client,
    outcome: typeof m.outcome === "string" ? m.outcome : "ok",
  };
  switch (row.action) {
    case "ai.recall":
      return {
        ...base,
        action: m.withQuery ? "recall_search" : m.timeline ? "recall_timeline" : "recall_index",
        count: num(m.resultCount),
      };
    case "ai.remember":
      return {
        ...base,
        action:
          m.update || m.outcome_kind === "merged" || m.outcome_kind === "updated" ? "update" : "remember",
        count: 1,
      };
    case "ai.forget":
      return { ...base, action: "forget", count: 1 };
    case "ai.fetch":
      return { ...base, action: "fetch", count: num(m.privateCount) ?? num(m.resultCount) ?? 1 };
    case "ai.search":
      return { ...base, action: "search", count: num(m.privateCount) ?? num(m.resultCount) };
    case "ai.page_create":
      return { ...base, action: "create", count: 1 };
    case "ai.page_update":
    case "ai.complete_task":
      return { ...base, action: "update", count: 1 };
    case "ai.list_tasks":
      return { ...base, action: "list", count: num(m.privateCount) ?? num(m.resultCount) };
    case "ai.list_pages":
      return { ...base, action: "list", count: num(m.resultCount) };
    case "ai.recent_changes":
      return { ...base, action: "recent_changes", count: num(m.resultCount) };
    case "memory.import":
      return { ...base, action: "import", count: num(m.created) };
    default:
      return { ...base, action: "erase_all", count: num(m.entries) };
  }
}

/**
 * The caller's own AI access log for their memory and private notes, newest first: time, client, action
 * and counts, from the audit log. Only rows of the caller's own credentials (never anyone else's, also not
 * for admins) and never query text: the audit log does not keep it for private calls. Keyset paging.
 */
export async function memoryAccessLog(
  db: Database,
  principal: Principal,
  input: { limit?: number; cursor?: string } = {},
): Promise<{ items: MemoryAccessEntry[]; nextCursor: string | null }> {
  sessionOnly(principal, "Open your AI access log");
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const [iso, id] = (input.cursor ?? "").split("|");
  const after = id && iso && !Number.isNaN(Date.parse(iso)) ? { at: iso, id } : null;
  const rows = await db
    .select()
    .from(auditLog)
    .where(
      and(
        eq(auditLog.organizationId, principal.organizationId),
        eq(auditLog.actorId, principal.userId),
        or(
          and(
            inArray(auditLog.actorType, ["api_key", "oauth_client"]),
            inArray(auditLog.action, MEMORY_TOOLS),
          ),
          and(
            inArray(auditLog.actorType, ["api_key", "oauth_client"]),
            inArray(auditLog.action, NOTE_TOOLS),
            sql`(${auditLog.metadata} ->> 'private') = 'true'`,
          ),
          and(eq(auditLog.actorType, "user"), inArray(auditLog.action, PERSON_ACTIONS)),
        ),
        after
          ? sql`(${auditLog.createdAt}, ${auditLog.id}) < (${after.at}::timestamptz, ${after.id})`
          : undefined,
      ),
    )
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(limit + 1);
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items: items.map(accessEntryOf),
    nextCursor: rows.length > limit && last ? `${last.createdAt.toISOString()}|${last.id}` : null,
  };
}

export const MEMORY_ACCESS_LABELS: Record<MemoryAccessEntry["action"], string> = {
  ...MEMORY_ACCESS_ACTIONS,
  erase_all: "Erase all",
};

// Import ------------------------------------------------------------------------------------------------

export type ImportCandidate = {
  /** Position in the parsed input; commit refers to nothing else, it gets the edited entries. */
  index: number;
  title: string;
  /** Markdown, with secrets already replaced by [redacted]. */
  content: string;
  kind: MemoryKind | null;
  tags: string[];
  /** The heading the entry stood under in the source, if any. */
  section: string | null;
  /** Secrets removed from title and content. */
  redacted: number;
  /** Nothing would be left to store (empty, or only secrets). */
  empty: boolean;
  /** Longer than `MAX_IMPORT_ENTRY_CHARS`; commit cuts it. */
  tooLong: boolean;
  /** An existing entry it probably repeats: same title, same text, or a similar title. */
  duplicate: { id: string; title: string; match: "title" | "content" | "similar" } | null;
  /** An earlier candidate with the same title or text. */
  duplicateOfIndex: number | null;
};

export type ImportPreview = {
  format: ImportFormat;
  candidates: ImportCandidate[];
  /** Entries found in the input; only the first `MAX_IMPORT_ENTRIES` are candidates. */
  total: number;
  truncated: boolean;
};

const contentKey = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** Parses pasted memory from another assistant into candidates, writing nothing. */
export async function previewMemoryImport(
  db: Database,
  principal: Principal,
  input: { text: string },
): Promise<ImportPreview> {
  sessionOnly(principal, "Import memory");
  if (input.text.length > MAX_IMPORT_CHARS) {
    throw invalid(
      "memory.import_too_long",
      `Import at most ${MAX_IMPORT_CHARS.toLocaleString("en")} characters at a time.`,
      { max: MAX_IMPORT_CHARS },
    );
  }
  const parsed = parseMemoryImport(input.text);
  const list = parsed.entries.slice(0, MAX_IMPORT_ENTRIES);
  const cleaned = list.map((entry, index) => {
    let redacted = 0;
    let empty = false;
    // A title derived from the text is derived again from the cleaned text, so a secret counts once.
    const derived = entry.title === deriveTitle(entry.content);
    let title = derived ? "" : entry.title;
    let content = entry.content;
    try {
      const clean = redactMemoryWrite({ title, markdown: entry.content });
      redacted = clean.count;
      title = (clean.title ?? "").trim();
      content = clean.markdown ?? "";
    } catch (error) {
      const details = (error as { details?: { redacted?: number } }).details;
      redacted = details?.redacted ?? 0;
      empty = true;
      title = "";
      content = "";
    }
    if (!title && content) title = deriveTitle(content);
    return { ...entry, index, title, content, redacted, empty: empty || !content.trim() };
  });

  const titleKeys = [...new Set(cleaned.filter((c) => c.title).map((c) => titleKey(c.title)))];
  const contentKeys = [...new Set(cleaned.filter((c) => c.content).map((c) => contentKey(c.content)))];
  const existing =
    titleKeys.length || contentKeys.length
      ? await db
          .select({
            id: page.id,
            title: page.title,
            titleKey: sql<string>`lower(trim(regexp_replace(${page.title}, '\\s+', ' ', 'g')))`,
            contentKey: sql<string>`lower(trim(regexp_replace(${page.contentMarkdown}, '\\s+', ' ', 'g')))`,
          })
          .from(page)
          .innerJoin(space, eq(space.id, page.spaceId))
          .where(
            and(
              myMemories(principal),
              or(
                titleKeys.length
                  ? sql`lower(trim(regexp_replace(${page.title}, '\\s+', ' ', 'g'))) = any(${sql.param(titleKeys)}::text[])`
                  : undefined,
                contentKeys.length
                  ? sql`lower(trim(regexp_replace(${page.contentMarkdown}, '\\s+', ' ', 'g'))) = any(${sql.param(contentKeys)}::text[])`
                  : undefined,
              ),
            ),
          )
      : [];
  const byTitle = new Map(existing.map((e) => [e.titleKey, e]));
  const byContent = new Map(existing.map((e) => [e.contentKey, e]));
  const seenTitle = new Map<string, number>();
  const seenContent = new Map<string, number>();
  const candidates: ImportCandidate[] = [];
  for (const c of cleaned) {
    const tk = c.title ? titleKey(c.title) : "";
    const ck = c.content ? contentKey(c.content) : "";
    let duplicate: ImportCandidate["duplicate"] = null;
    const sameContent = ck ? byContent.get(ck) : undefined;
    const sameTitle = tk ? byTitle.get(tk) : undefined;
    if (sameContent) duplicate = { id: sameContent.id, title: sameContent.title, match: "content" };
    else if (sameTitle) duplicate = { id: sameTitle.id, title: sameTitle.title, match: "title" };
    else if (c.title && !c.empty) {
      const [similar] = await similarMemories(db, principal, c.title, undefined, 1);
      if (similar) duplicate = { ...similar, match: "similar" };
    }
    const earlier = (ck ? seenContent.get(ck) : undefined) ?? (tk ? seenTitle.get(tk) : undefined);
    if (ck && !seenContent.has(ck)) seenContent.set(ck, c.index);
    if (tk && !seenTitle.has(tk)) seenTitle.set(tk, c.index);
    candidates.push({
      index: c.index,
      title: c.title,
      content: c.content,
      kind: c.kind,
      tags: c.tags,
      section: c.section,
      redacted: c.redacted,
      empty: c.empty,
      tooLong: c.content.length > MAX_IMPORT_ENTRY_CHARS,
      duplicate,
      duplicateOfIndex: typeof earlier === "number" ? earlier : null,
    });
  }
  return {
    format: parsed.format,
    candidates,
    total: parsed.entries.length,
    truncated: parsed.entries.length > list.length,
  };
}

export type ImportEntryInput = {
  title?: string;
  content: string;
  kind?: MemoryKind | null;
  tags?: string[];
};

export type ImportResult = {
  created: Array<{ id: string; title: string }>;
  /** Entries not stored, by their position in the request. */
  skipped: Array<{ index: number; reason: "empty" }>;
  redacted: number;
};

/**
 * Stores the entries the person picked (and edited) from a preview as memory, in one transaction:
 * `createdVia` "Import", secrets removed as `remember` does, no Inbox notice. Up to `MAX_IMPORT_ENTRIES`
 * entries and `MAX_IMPORT_CHARS` characters; longer entries are cut at `MAX_IMPORT_ENTRY_CHARS`.
 */
export async function commitMemoryImport(
  db: Database,
  principal: Principal,
  input: { entries: ImportEntryInput[] },
  meta?: RequestMeta,
): Promise<ImportResult> {
  sessionOnly(principal, "Import memory");
  const { entries } = input;
  if (!entries.length) throw invalid("memory.import_empty", "Choose at least one entry to import.");
  if (entries.length > MAX_IMPORT_ENTRIES)
    throw invalid("memory.import_too_many", `Import at most ${MAX_IMPORT_ENTRIES} entries at a time.`, {
      max: MAX_IMPORT_ENTRIES,
    });
  const chars = entries.reduce((n, e) => n + e.content.length + (e.title?.length ?? 0), 0);
  if (chars > MAX_IMPORT_CHARS) {
    throw invalid(
      "memory.import_too_long",
      `Import at most ${MAX_IMPORT_CHARS.toLocaleString("en")} characters at a time.`,
      { max: MAX_IMPORT_CHARS },
    );
  }
  const personal = await ensurePersonalSpace(db, principal);
  const importer: Principal = { ...principal, client: "Import" };
  const result: ImportResult = { created: [], skipped: [], redacted: 0 };
  await db.transaction(async (txn) => {
    const tx = txn as unknown as Database;
    for (const [index, entry] of entries.entries()) {
      let clean: ReturnType<typeof redactMemoryWrite>;
      try {
        // Redacted before cutting, so a secret across the cut is still found whole.
        clean = redactMemoryWrite({ title: entry.title?.trim() ?? "", markdown: entry.content });
      } catch {
        result.skipped.push({ index, reason: "empty" });
        continue;
      }
      const markdown = (clean.markdown ?? "").slice(0, MAX_IMPORT_ENTRY_CHARS).trim();
      if (!markdown) {
        result.skipped.push({ index, reason: "empty" });
        continue;
      }
      result.redacted += clean.count;
      const title = (clean.title ?? "").trim().slice(0, 200) || deriveTitle(markdown) || "Imported memory";
      const created = await createPage(tx, importer, {
        spaceId: personal.id,
        title,
        markdown,
        isMemory: true,
        memoryKind: entry.kind ?? null,
        memoryTags: normalizeTags(entry.tags),
      });
      result.created.push({ id: created.id, title: created.title });
    }
  });
  // Counts only: the person's access log lists imports; admins see that one happened, never what.
  await appendAudit(
    db,
    principal,
    {
      action: "memory.import",
      metadata: { created: result.created.length, skipped: result.skipped.length, redacted: result.redacted },
    },
    meta,
  );
  return result;
}
