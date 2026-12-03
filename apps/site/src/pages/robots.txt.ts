/** robots.txt, generated so the sitemap address comes from SITE_URL in src/config.ts. */
import type { APIRoute } from "astro";
import { SITE_URL } from "../config";

export const GET: APIRoute = () =>
  new Response(`User-agent: *\nAllow: /\n\nSitemap: ${new URL("/sitemap-index.xml", SITE_URL)}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
