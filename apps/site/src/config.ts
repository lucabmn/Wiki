/*
 * PLACEHOLDERS: the addresses below use the reserved .example domain until real ones exist.
 * They are the only place the site names a domain; astro.config.mjs reads SITE_URL from here.
 */

/** Public address of this marketing site and docs (canonical URLs, sitemap). */
export const SITE_URL = "https://octavo.example";

/** Where the product app lives. Every "Sign in" / "Get started" link points here. */
export const APP_URL = "https://app.octavo.example";

/** Where Enterprise enquiries go. */
export const CONTACT_EMAIL = "sales@octavo.example";

export const SITE = {
  name: "Octavo",
  description:
    "Octavo is one wiki for what your company knows and what each person knows. Claude, Langdock and any MCP client search it, cite it and remember into it, with the same permissions people have.",
  repoUrl: "https://github.com/lucabmn/Wiki",
  /** Base for "Edit this page" links in the docs. */
  docsEditBase: "https://github.com/lucabmn/Wiki/edit/main/apps/site/src/content/docs/",
} as const;

export const links = {
  signIn: `${APP_URL}/login`,
  getStarted: `${APP_URL}/signup`,
  license: `${SITE.repoUrl}/blob/main/LICENSE`,
  contact: `mailto:${CONTACT_EMAIL}`,
} as const;
