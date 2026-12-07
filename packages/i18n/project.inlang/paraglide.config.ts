import { fileURLToPath } from "node:url";
import { defineConfig } from "@inlang/paraglide-js";

// Read by the CLI (`pnpm i18n:compile`, postinstall) and by the Vite plugin in apps/web, so both emit the same code.
export default defineConfig({
  outdir: fileURLToPath(new URL("../src/paraglide", import.meta.url)),
  // No locale in the URL. `custom-user` exists on the server only (apps/web/src/server/locale.ts) and reads the
  // signed-in user's choice; `custom-default` (src/locale.ts) answers "de" when there is no cookie yet.
  strategy: ["custom-user", "cookie", "custom-default"],
  cookieName: "octavo-locale",
  cookieSameSite: "lax",
  emitTsDeclarations: true,
  // Physical files, so vitest and node scripts can import the output without the Vite plugin.
  outputStructure: "locale-modules",
});
