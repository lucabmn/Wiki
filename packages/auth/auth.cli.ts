// Entry for the Better Auth CLI (`pnpm dlx auth generate --config auth.cli.ts`): regenerates the auth tables.
import { createDatabase } from "@octavo/db";
import { createAuth } from "./src/server.ts";

export const auth = createAuth(createDatabase("pglite://memory").db);
