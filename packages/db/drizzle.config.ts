import { defineConfig } from "drizzle-kit";

// Generation only diffs the TypeScript schema against migrations/meta; no database connection is needed.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./migrations",
  casing: "snake_case",
});
