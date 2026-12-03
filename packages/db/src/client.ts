import { mkdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite-pgvector";
import { resolveFromRoot } from "@octavo/env/paths";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema/index.ts";

export type Schema = typeof schema;

/** Works with both drivers: node-postgres in production, PGlite for zero-dependency dev. */
export type Database = PgDatabase<PgQueryResultHKT, Schema>;

export type DatabaseHandle = {
  db: Database;
  kind: "postgres" | "pglite";
  close: () => Promise<void>;
};

const PGLITE_PREFIX = "pglite://";

/** `pglite://./.data/pglite` (relative to the repo root), `pglite://memory`, or `postgres://…`. */
export function createDatabase(url: string): DatabaseHandle {
  if (url.startsWith(PGLITE_PREFIX)) {
    const target = url.slice(PGLITE_PREFIX.length);
    const dataDir = target === "memory" || target === "" ? "memory://" : resolveFromRoot(target);
    if (dataDir !== "memory://") mkdirSync(dataDir, { recursive: true });
    const client = new PGlite(dataDir, { extensions: { vector, pg_trgm } });
    const db = drizzlePglite({ client, schema, casing: "snake_case" });
    return { db: db as unknown as Database, kind: "pglite", close: () => client.close() };
  }
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  const db = drizzlePg({ client: pool, schema, casing: "snake_case" });
  return { db: db as unknown as Database, kind: "postgres", close: () => pool.end() };
}
