import { type Auth, createAuth } from "@octavo/auth";
import { createDatabase, type DatabaseHandle, runMigrations } from "@octavo/db";
import { env } from "@octavo/env";
import { syncMicrosoftPhoto } from "@octavo/core/avatars";
import { schedulePruneChanges } from "@octavo/core/changes";
import { storageFromEnv } from "@octavo/core/files/storage";
import { type JobWorker, startJobWorker } from "@octavo/core/jobs/worker";
import { scheduleKnowledgeUpkeep } from "@octavo/core/knowledge-upkeep";
import { scheduleMemoryRetention } from "@octavo/core/memory-privacy";
import type { SearchWorker } from "@octavo/core/search/indexer";
import "./register.ts";
import { bootstrapSearch } from "./search-bootstrap.ts";

export type ServerContext = {
  db: DatabaseHandle["db"];
  auth: Auth;
  handle: DatabaseHandle;
  search: SearchWorker;
  /** Background jobs: a polling loop on a server; on serverless drained after writes and by /api/cron. */
  jobs: JobWorker;
};

// Kept on globalThis so Vite's SSR hot reload never opens a second PGlite on the same directory.
const store = globalThis as typeof globalThis & { __octavo?: Promise<ServerContext> };

async function boot(): Promise<ServerContext> {
  const handle = createDatabase(env.DATABASE_URL);
  await runMigrations(handle);
  const storage = storageFromEnv(env);
  const auth = createAuth(handle.db, {
    onProviderSignIn: (userId) => syncMicrosoftPhoto(handle.db, storage, userId),
  });
  const search = await bootstrapSearch(handle.db);
  await schedulePruneChanges(handle.db);
  await scheduleMemoryRetention(handle.db);
  await scheduleKnowledgeUpkeep(handle.db);
  const jobs = startJobWorker(handle.db, { loop: !env.isServerless });
  console.info(`[octavo] ready on ${env.APP_URL} (${handle.kind}, ${env.DEPLOYMENT_MODE})`);
  return { db: handle.db, auth, handle, search, jobs };
}

/** Validates env, opens the database, applies migrations and builds auth, exactly once per process. */
export function getServerContext(): Promise<ServerContext> {
  store.__octavo ??= boot().catch((error: unknown) => {
    store.__octavo = undefined;
    throw error;
  });
  return store.__octavo;
}
