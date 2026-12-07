import { m } from "@octavo/i18n/messages";
import { placeName } from "#/features/notes/marks.tsx";
import { client } from "#/lib/orpc.ts";

export type PageHit = { id: string; title: string; icon: string | null; spaceName: string };

/** Pages whose title matches; with an empty query, the pages the person opened last. */
export async function findPages(query: string): Promise<PageHit[]> {
  const q = query.trim();
  const rows = q ? await client.search.suggest({ q, limit: 8 }) : await client.me.recent({ limit: 6 });
  return rows.map((p) => ({
    id: p.id,
    title: p.title || m.common_untitled(),
    icon: p.icon,
    spaceName: placeName(p),
  }));
}
