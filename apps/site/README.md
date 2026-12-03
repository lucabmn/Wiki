# Octavo site

Marketing homepage and documentation for Octavo, built with Astro (static output), MDX and Tailwind 4.
Design tokens and the logo come from `packages/ui` by relative path.

## Commands

`apps/site` is not part of the pnpm workspace yet. Run everything inside this folder:

```sh
pnpm install --ignore-workspace
pnpm --ignore-workspace dev       # http://localhost:4321
pnpm --ignore-workspace build     # astro build, then the Pagefind index into dist/pagefind
pnpm --ignore-workspace preview   # serve dist/ on port 4321 (search works here, not in dev)
pnpm --ignore-workspace check     # astro check
```

## Structure

```
src/
  config.ts              APP_URL, repo URL and outbound links
  docs.config.ts         docs navigation: groups, slugs, the index slug
  content.config.ts      docs collection schema (title, description, navLabel?, draft)
  content/docs/          one .mdx per page, path = slug
  layouts/Base.astro     <head>, meta, OG, fonts
  layouts/Docs.astro     sidebar, breadcrumb, article, TOC rail, prev/next
  pages/                 index, docs/[...slug], 404
  components/
    home/                homepage sections
    app/                 AppWindow: the product mock used in the hero and sections
    docs/                sidebar, TOC, search dialog
    mdx/                 components available in every docs page
    Landscape.astro      generated ridgeline scene (daybreak and dusk)
  lib/                   ridge generator, Shiki theme, docs helpers
  styles/                global tokens and utilities, prose, diagrams
```

## Writing docs

Add a file under `src/content/docs/<group>/<page>.mdx` and list its slug in `src/docs.config.ts`.
Pages with `draft: true` show in `pnpm dev` with a badge and are left out of the build.
`/docs/` renders `get-started/introduction`.

Frontmatter:

```yaml
title: How search works
description: One sentence shown under the title and in search results.
navLabel: Search # optional, shorter label for the sidebar
draft: false
```

## MDX components

Every component below is available without an import.

| Component | Props | Use |
| --- | --- | --- |
| `<Callout>` | `kind?: "info" \| "tip" \| "warning" \| "danger"`, `title?` | A note set apart from the text. |
| `<Steps>` | none | Wrap an ordered list; each item becomes a numbered step. |
| `<Tabs>` / `<Tab>` | `Tab`: `label` | Alternative content, one panel visible. |
| `<CodeTabs>` | `labels?: string[]` | Wrap several fenced code blocks; one tab per block. Without labels the code language is used. |
| `<EnvTable>` | `vars: { name, default?, description }[]` | Environment variable reference. |
| `<Figure>` | `caption` | Wrap a diagram or image with a caption. |
| `<Kbd>` | none | A key: `<Kbd>Ctrl</Kbd> <Kbd>K</Kbd>`. |
| `<LinkCard>` | `href`, `title`, `description?` | A prominent link to another page. |
| `<SearchPipelineDiagram>` | `caption?` | Page to passages, as used by hybrid search. |
| `<McpFlowDiagram>` | `caption?` | Assistant, MCP, Octavo, permission check. |
| `<DeploymentDiagram>` | `caption?` | Containers in a self-hosted install. |
| `<ConceptsDiagram>` | `caption?` | Workspace, spaces, pages, roles. |
| `<SequenceDiagram>` | `lanes: string[]`, `steps: { from, to, label, mark? }[]`, `label`, `caption?` | Messages between 2–4 parties. `from === to` is an action inside one party. Lanes and arrows when wide, a numbered list under 560px. |
| `<OAuthConnectDiagram>` | `client?` (default "Claude"), `caption?` | OAuth connect sequence: discovery, registration, sign-in, consent, token. |
| `<SsoSignInDiagram>` | `provider?` (default "Entra ID"), `caption?` | Workspace SSO sign-in sequence. |
| `<AccessDiagram>` | `caption?` | Who sees what: four roles and an assistant against a workspace and a private space. |
| `<AiGateDiagram>` | `caption?` | The checks a read and a write call from an assistant pass. |
| `<EmbeddingFlowDiagram>` | `caption?` | What leaves the host for each embedding provider. |
| `<TrustBoundaryDiagram>` | `caption?` | Callers, the checked entry point, opt-in outbound services. |
| `<VersionTimelineDiagram>` | `caption?` | A page's history with a restore. |
| `<BackupRestoreDiagram>` | `caption?` | Database and files, the backup set, restore into a fresh install. |

Diagrams are HTML with small inline SVG parts, so they reflow at narrow widths (container queries). They carry `data-pagefind-ignore`, use token colours only, mark one thing in `--mark`, and their connector motion runs a few cycles and stops; it is off under `prefers-reduced-motion`.

Fenced code blocks get the Octavo Shiki theme, a language label and a copy button automatically.

````mdx
<Callout kind="warning" title="Re-index after switching">
  Changing the embedding provider re-embeds every page.
</Callout>

<CodeTabs labels={["Local", "OpenAI-compatible"]}>
  ```dotenv
  EMBEDDING_PROVIDER=local
  ```
  ```dotenv
  EMBEDDING_PROVIDER=openai
  ```
</CodeTabs>
````

## Search

Pagefind indexes the built HTML (`data-pagefind-body` on the docs article). Open it with `/` or Ctrl/⌘ K.
In `pnpm dev` the dialog says that search needs a build.
