/*
 * Limits and options of AI memory shared by core, the API, the MCP tools and the web app. Pure: no database,
 * so the browser can import it.
 */

/** Tags per memory entry, and characters per tag. */
export const MAX_MEMORY_TAGS = 5;
export const MAX_TAG_LENGTH = 32;

/**
 * Tags as stored: trimmed, lower-case, a leading `#` dropped, inner whitespace as `-`, at most
 * `MAX_TAG_LENGTH` characters, empty and duplicate ones dropped, at most `MAX_MEMORY_TAGS`.
 */
export function normalizeTags(tags: ReadonlyArray<string> | null | undefined): string[] {
  const out: string[] = [];
  for (const raw of tags ?? []) {
    const tag = raw
      .normalize("NFC")
      .trim()
      .replace(/^#+/, "")
      .toLowerCase()
      .replace(/[\s,]+/g, "-")
      .replace(/[^\p{L}\p{N}._/+-]/gu, "")
      .replace(/-{2,}/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, MAX_TAG_LENGTH)
      .replace(/-+$/, "");
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length === MAX_MEMORY_TAGS) break;
  }
  return out;
}

/** The personal retention choices in months (null: keep until deleted). */
export const MEMORY_RETENTION_MONTHS = [3, 6, 12, 24] as const;
export type MemoryRetentionMonths = (typeof MEMORY_RETENTION_MONTHS)[number];
/** The workspace cap admins may set (null: no cap). */
export const MEMORY_RETENTION_MAX_MONTHS = [3, 6, 12, 24, 36] as const;

/** A handoff expires after this many days unless the AI says otherwise. */
export const HANDOFF_DEFAULT_DAYS = 90;
/** The index shows the latest handoff first when it is at most this old. */
export const HANDOFF_RECENT_DAYS = 14;
/** `expires_in_days` the AI may set. */
export const MAX_EXPIRES_IN_DAYS = 3650;

/** Trashed memory entries are deleted for good after this many days. */
export const MEMORY_TRASH_DAYS = 30;

/** The daily job that trashes due memory entries and deletes old ones from the trash. */
export const MEMORY_RETENTION_JOB = "memory.retention";

/** Import: entries per request and characters of input. */
export const MAX_IMPORT_ENTRIES = 200;
export const MAX_IMPORT_CHARS = 400_000;
/** An imported entry longer than this is flagged (and cut on commit). */
export const MAX_IMPORT_ENTRY_CHARS = 20_000;

/** What the person types to erase all AI memory. */
export const ERASE_ALL_CONFIRMATION = "DELETE MY AI MEMORY";

/** Version of the export document's shape. */
export const MEMORY_EXPORT_SCHEMA_VERSION = 1;

/** The audit actions an AI access log covers, and the word each shows as. */
export const MEMORY_ACCESS_ACTIONS = {
  recall_index: "Recall index",
  recall_search: "Recall search",
  recall_timeline: "Recall timeline",
  fetch: "Fetch",
  search: "Search",
  remember: "Remember",
  update: "Update",
  forget: "Forget",
  create: "Create note",
  list: "List notes",
  recent_changes: "Recent changes",
  import: "Import",
} as const;
export type MemoryAccessAction = keyof typeof MEMORY_ACCESS_ACTIONS;
