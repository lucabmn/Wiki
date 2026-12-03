import { existsSync, rmSync } from "node:fs";
import { env } from "@octavo/env";
import { resolveFromRoot } from "@octavo/env/paths";

// Deletes the local PGlite directory and stored files. Refuses to touch a real Postgres server.
if (!env.DATABASE_URL.startsWith("pglite://") || env.DATABASE_URL === "pglite://memory") {
  console.error("db:reset only works with a pglite:// DATABASE_URL. Drop a Postgres database yourself.");
  process.exit(1);
}
for (const dir of [resolveFromRoot(env.DATABASE_URL.slice("pglite://".length)), env.STORAGE_FS_PATH]) {
  if (existsSync(dir)) {
    rmSync(dir, { recursive: true, force: true });
    console.info(`Removed ${dir}`);
  }
}
console.info("Local data reset. Run `pnpm db:seed` to load the demo workspace.");
