/**
 * Docs sidebar: the single source of order and grouping.
 * Each slug is the file path under src/content/docs without extension (e.g. "search/how-search-works").
 * Pages marked `draft: true` in frontmatter are left out of the nav and the build, except in `astro dev`.
 */
export interface DocsGroup {
  label: string;
  items: string[];
}

export const docsNav: DocsGroup[] = [
  { label: "Get started", items: ["get-started/introduction", "get-started/quickstart"] },
  {
    label: "Writing",
    items: [
      "writing/editor",
      "writing/images-and-files",
      "writing/import",
      "writing/links-and-backlinks",
      "writing/private-notes",
      "writing/read-confirmations",
      "writing/sharing-and-export",
      "writing/tasks-and-mentions",
      "writing/templates",
      "writing/version-history",
    ],
  },
  { label: "Search", items: ["search/how-search-works", "search/embedding-providers"] },
  {
    label: "Connect AI",
    items: [
      "connect-ai/overview",
      "connect-ai/company-ai",
      "connect-ai/claude",
      "connect-ai/other-assistants",
      "connect-ai/langdock",
      "connect-ai/ai-memory",
      "connect-ai/memory-privacy",
      "connect-ai/mcp-tools",
      "connect-ai/rest-api",
    ],
  },
  {
    label: "Security",
    items: [
      "security/overview",
      "security/permissions",
      "security/sso-entra",
      "security/sso-oidc-saml",
      "security/audit-log",
    ],
  },
  {
    label: "Self-hosting",
    items: ["self-hosting/docker", "self-hosting/configuration", "self-hosting/backups", "self-hosting/upgrades"],
  },
];

/** The page served at /docs/. */
export const docsIndexSlug = "get-started/introduction";
