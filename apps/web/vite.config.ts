import { cpSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { paraglideVitePlugin } from "@inlang/paraglide-js";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite-plus";

const migrations = fileURLToPath(new URL("../../packages/db/migrations", import.meta.url));
const i18nProject = fileURLToPath(new URL("../../packages/i18n/project.inlang", import.meta.url));

// Local embeddings: transformers.js loads the native ONNX runtime (.node binaries) at runtime.
const localModelPackages = ["@huggingface/transformers"];
// Packages that read sibling files (wasm, data, extension bundles) at runtime must not be bundled.
const runtimeFilePackages = [
  "@electric-sql/pglite",
  "@electric-sql/pglite-pgvector",
  "sharp",
  ...localModelPackages,
];
// A Vercel function cannot run local models (see packages/env), so their 135 MB stay out of it.
const tracedPackages = process.env.VERCEL
  ? runtimeFilePackages.filter((name) => !localModelPackages.includes(name))
  : runtimeFilePackages;

export default defineConfig(({ command }) => ({
  ssr: { external: [...runtimeFilePackages, "@electric-sql/pglite/contrib/pg_trgm"] },
  server: { port: Number(process.env.PORT ?? 3000), strictPort: true },
  plugins: [
    // Recompiles packages/i18n/messages into typed functions on change (options: project.inlang/paraglide.config.ts).
    // A build gets one module per message, so each route chunk carries only the messages it renders.
    paraglideVitePlugin({
      project: i18nProject,
      ...(command === "build" ? { outputStructure: "message-modules" as const } : {}),
    }),
    tailwindcss(),
    tanstackStart({ srcDirectory: "src" }),
    nitro({
      // PGlite and native/wasm packages load sibling files at runtime: keep them whole in .output.
      traceDeps: [...tracedPackages.map((name) => `${name}*`), "pg*"],
      // Vercel only (the `vercel` preset reads these): a daily Cron Job calls /api/cron, which runs due jobs
      // such as memory retention (03:00 UTC) and needs CRON_SECRET; the route stops itself after 50 s.
      vercel: {
        config: { version: 3, crons: [{ path: "/api/cron", schedule: "15 3 * * *" }] },
        functionRules: { "/api/cron": { maxDuration: 60 } },
      },
      hooks: {
        compiled(nitro) {
          // The server applies migrations at boot; ship them next to the entry (.output/server/migrations).
          cpSync(migrations, `${nitro.options.output.serverDir}/migrations`, { recursive: true });
        },
      },
    }),
    viteReact(),
  ],
}));
