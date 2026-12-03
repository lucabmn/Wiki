import { defineConfig } from "astro/config";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { octavoTheme } from "./src/lib/shiki-theme.ts";
import { SITE_URL } from "./src/config.ts";

export default defineConfig({
  site: SITE_URL,
  output: "static",
  trailingSlash: "ignore",
  integrations: [mdx(), sitemap({ filter: (page) => !page.endsWith("/404/") })],
  markdown: {
    shikiConfig: { theme: octavoTheme, wrap: false },
  },
  server: { port: 4321 },
  devToolbar: { enabled: false },
  vite: {
    // Pin the tsconfig so Vite never walks up into the monorepo root (its extends chain is not installed here).
    tsconfig: "./tsconfig.json",
    plugins: [tailwindcss()],
    server: { fs: { allow: ["../.."] } },
  },
});
