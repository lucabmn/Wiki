import type { Database } from "@octavo/db";
import { page, space } from "@octavo/db/schema";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { readablePageCondition } from "./access.ts";
import type { Principal } from "./principal.ts";

/** `[[Title]]` or `[[Title|label]]`; `![[…]]` (an embed in Obsidian) is left alone. */
const WIKILINK = /(?<!!)\[\[([^[\]|\n]{1,200})(?:\|([^[\]\n]{1,200}))?\]\]/g;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

export type WikiLink = { raw: string; title: string; label: string };
export type ResolvedWikiLink = { title: string; pageId: string | null };
export type WikiLinkResolution = { markdown: string; links: ResolvedWikiLink[] };

/** Same comparison as the SQL below: whitespace collapsed, trimmed, case-insensitive. */
export const titleKey = (title: string) => title.replace(/\s+/g, " ").trim().toLowerCase();

/** Calls `replace` for each wiki link outside fenced code blocks and inline code spans. */
function mapWikiLinks(markdown: string, replace: (link: WikiLink) => string): string {
  let fence: string | null = null;
  return markdown
    .split("\n")
    .map((line) => {
      const marker = FENCE.exec(line)?.[1];
      if (marker && (!fence || (marker[0] === fence[0] && marker.length >= fence.length))) {
        fence = fence ? null : marker;
        return line;
      }
      if (fence) return line;
      // Odd segments are inline code spans.
      return line
        .split(/(`+[^`]*?`+)/)
        .map((part, i) =>
          i % 2
            ? part
            : part.replace(WIKILINK, (raw, title: string, label?: string) => {
                const clean = title.trim();
                return clean ? replace({ raw, title: clean, label: (label ?? clean).trim() || clean }) : raw;
              }),
        )
        .join("");
    })
    .join("\n");
}

export function findWikiLinks(markdown: string): WikiLink[] {
  const found: WikiLink[] = [];
  mapWikiLinks(markdown, (link) => {
    found.push(link);
    return link.raw;
  });
  return found;
}

const escapeLabel = (label: string) => label.replace(/([\\[\]*_`])/g, "\\$1");

/**
 * Turns `[[Page title]]` into links to pages the caller can read. A title matches when it equals a page
 * title ignoring case and repeated spaces. Several matches: a page in `spaceId` (where the text is being
 * written) wins, then the shared wiki over the private space, then the most recently updated page.
 * Unresolved links stay as the typed text, so they can be resolved later or created.
 */
export async function resolveWikiLinks(
  db: Database,
  principal: Principal,
  markdown: string,
  options: { spaceId?: string | null } = {},
): Promise<WikiLinkResolution> {
  const links = findWikiLinks(markdown);
  if (!links.length) return { markdown, links: [] };
  const keys = [...new Set(links.map((l) => titleKey(l.title)))];
  const titleExpr = sql`lower(trim(regexp_replace(${page.title}, '\\s+', ' ', 'g')))`;
  // A bare `false` is a positional ORDER BY constant to Postgres, so compare instead.
  const sameSpace = sql`${page.spaceId} = ${options.spaceId ?? ""}`;
  const rows = await db
    .select({ id: page.id, key: titleExpr.mapWith(String) })
    .from(page)
    .innerJoin(space, eq(space.id, page.spaceId))
    .where(
      and(
        sql`${titleExpr} = any(array[${sql.join(
          keys.map((k) => sql`${k}`),
          sql`, `,
        )}]::text[])`,
        isNull(page.deletedAt),
        readablePageCondition(principal),
      ),
    )
    .orderBy(desc(sameSpace), sql`${space.kind} = 'personal'`, desc(page.updatedAt));
  const best = new Map<string, string>();
  for (const r of rows) if (!best.has(r.key)) best.set(r.key, r.id);
  const resolved = new Map<string, ResolvedWikiLink>();
  const out = mapWikiLinks(markdown, (link) => {
    const id = best.get(titleKey(link.title)) ?? null;
    resolved.set(titleKey(link.title), { title: link.title, pageId: id });
    return id ? `[${escapeLabel(link.label)}](/pages/${id})` : link.raw;
  });
  return { markdown: out, links: [...resolved.values()] };
}
