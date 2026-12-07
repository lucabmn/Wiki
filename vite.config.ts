import { defineConfig } from "vite-plus";

// Workspace-wide lint, format and unit-test settings. The web app has its own vite.config.ts for dev/build.
export default defineConfig({
  fmt: {
    printWidth: 110,
    ignorePatterns: [
      // Only the V2 workspace is ours to format; repo docs, CI and agent files keep their own style.
      "apps/site/**",
      ".claude/**",
      ".github/**",
      "docs/**",
      "tickets/**",
      "*.md",
      "packages/ui/src/styles/tokens.css",
      "packages/ui/src/assets/**",
      "**/migrations/**",
      "**/routeTree.gen.ts",
      "**/.output/**",
      "packages/i18n/src/paraglide/**",
      "pnpm-lock.yaml",
    ],
  },
  lint: {
    plugins: ["typescript", "react", "import"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    ignorePatterns: [
      "apps/site/**",
      "**/migrations/**",
      "**/routeTree.gen.ts",
      "**/.output/**",
      "**/dist/**",
      "packages/i18n/src/paraglide/**",
    ],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      "typescript/no-explicit-any": "error",
      "no-console": ["warn", { allow: ["warn", "error", "info"] }],
    },
    options: { typeAware: true, typeCheck: true },
  },
  test: {
    include: ["packages/*/src/**/*.test.ts", "apps/web/src/**/*.test.ts"],
  },
  run: {
    // Scripts like db:seed, db:reset and dev have side effects; never replay them from cache.
    cache: { scripts: false },
  },
});
