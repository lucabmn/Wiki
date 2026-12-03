import { cpSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite-plus";

const migrations = fileURLToPath(new URL("../../packages/db/migrations", import.meta.url));

// Packages that read sibling files (wasm, data, extension bundles) at runtime must not be bundled.
const runtimeFilePackages = [
  "@electric-sql/pglite",
  "@electric-sql/pglite-pgvector",
  "sharp",
  // Local embeddings: transformers.js loads the native ONNX runtime (.node binaries) at runtime.
  "@huggingface/transformers",
];

export default defineConfig({
  ssr: { external: [...runtimeFilePackages, "@electric-sql/pglite/contrib/pg_trgm"] },
  server: { port: Number(process.env.PORT ?? 3000), strictPort: true },
  plugins: [
    tailwindcss(),
    tanstackStart({ srcDirectory: "src" }),
    nitro({
      // PGlite and native/wasm packages load sibling files at runtime: keep them whole in .output.
      traceDeps: [...runtimeFilePackages.map((name) => `${name}*`), "pg*"],
      hooks: {
        compiled(nitro) {
          // The server applies migrations at boot; ship them next to the entry (.output/server/migrations).
          cpSync(migrations, `${nitro.options.output.serverDir}/migrations`, { recursive: true });
        },
      },
    }),
    viteReact(),
  ],
});
