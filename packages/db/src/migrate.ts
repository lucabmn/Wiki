import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import type { DatabaseHandle } from "./client.ts";

/**
 * Finds the SQL migrations: next to this source file in a checkout, or copied next to the
 * bundled server entry (`.output/server/migrations`) in a production build.
 */
export function migrationsFolder(): string {
  const candidates = [
    process.env.OCTAVO_MIGRATIONS_DIR,
    fileURLToPath(new URL("../migrations", import.meta.url)),
    process.argv[1] ? join(dirname(process.argv[1]), "migrations") : undefined,
  ];
  for (const dir of candidates) {
    if (dir && existsSync(join(dir, "meta", "_journal.json"))) return dir;
  }
  throw new Error("Database migrations not found. Set OCTAVO_MIGRATIONS_DIR to the migrations folder.");
}

export async function runMigrations(handle: DatabaseHandle): Promise<void> {
  const config = { migrationsFolder: migrationsFolder() };
  // The drizzle migrators are typed per driver; the handle kind tells us which one we hold.
  if (handle.kind === "pglite") await migratePglite(handle.db as never, config);
  else await migratePg(handle.db as never, config);
}
