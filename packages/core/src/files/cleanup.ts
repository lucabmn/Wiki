import type { Database } from "@octavo/db";
import { file } from "@octavo/db/schema";
import { env } from "@octavo/env";
import { inArray } from "drizzle-orm";
import { enqueue, registerJobHandler } from "../jobs/queue.ts";
import { type StorageDriver, storageFromEnv } from "./storage.ts";

/*
 * File rows go with their page (foreign key cascade); the stored bytes do not. Before deleting pages for
 * good, callers collect the storage keys and queue them here, so the blobs are removed too.
 */

export const DELETE_BLOBS_JOB = "files.delete_blobs";

/** Storage keys of the files attached to these pages. */
export async function storageKeysOf(db: Database, pageIds: string[]): Promise<string[]> {
  if (!pageIds.length) return [];
  const rows = await db
    .select({ key: file.storageKey })
    .from(file)
    .where(inArray(file.pageId, [...new Set(pageIds)]));
  return rows.map((r) => r.key);
}

/** Queues the deletion of stored files whose rows are gone. Keys are random and say nothing about content. */
export async function queueBlobDeletion(db: Database, organizationId: string, keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += 100) {
    await enqueue(db, {
      kind: DELETE_BLOBS_JOB,
      organizationId,
      payload: { keys: keys.slice(i, i + 100) },
      maxAttempts: 8,
    });
  }
}

let storage: StorageDriver | undefined;

registerJobHandler<{ keys?: unknown }>(DELETE_BLOBS_JOB, async (payload) => {
  const keys = Array.isArray(payload.keys)
    ? payload.keys.filter((k): k is string => typeof k === "string")
    : [];
  storage ??= storageFromEnv(env);
  for (const key of keys) await storage.delete(key);
});
