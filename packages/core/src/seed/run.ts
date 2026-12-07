/** `pnpm db:seed`: the demo workspace in DATABASE_URL (stop the dev server first when using PGlite). */
import { createDatabase, runMigrations } from "@octavo/db";
import { env } from "@octavo/env";
import { storageFromEnv } from "../files/storage.ts";
import { seedDemo } from "./demo.ts";
import { SEED_DOMAIN, SEED_PASSWORD, WORKSPACE } from "./spaces.ts";

const handle = createDatabase(env.DATABASE_URL);
try {
  await runMigrations(handle);
  const result = await seedDemo(handle.db, storageFromEnv(env));
  console.info(
    `Seeded ${WORKSPACE.name}: ${result.users} users, ${result.groups} groups, ${result.spaces} spaces, ${result.pages} pages (${result.createdPages} new), ${result.images} new images, ${result.privateNotes} private notes and memories, ${result.proposals} AI proposals.`,
  );
  console.info(
    `Sign in as mara@${SEED_DOMAIN} (owner), jonas@, ines@ or theo@ with the password "${SEED_PASSWORD}".`,
  );
} finally {
  await handle.close();
}
