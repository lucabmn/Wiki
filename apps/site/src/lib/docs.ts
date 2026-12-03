import { getCollection, type CollectionEntry } from "astro:content";
import { docsIndexSlug, docsNav } from "../docs.config";

export type DocEntry = CollectionEntry<"docs">;

export interface NavItem {
  slug: string;
  href: string;
  label: string;
  group: string;
}

export function docHref(slug: string) {
  return slug === docsIndexSlug ? "/docs/" : `/docs/${slug}/`;
}

/** Published docs, plus drafts while developing. */
export async function getDocs() {
  return getCollection("docs", (entry) => import.meta.env.DEV || !entry.data.draft);
}

/** Sidebar order from docs.config, resolved against the entries that exist. */
export async function getNav() {
  const docs = await getDocs();
  const byId = new Map(docs.map((d) => [d.id, d]));
  const groups = docsNav
    .map((group) => ({
      label: group.label,
      items: group.items.flatMap((slug): NavItem[] => {
        const entry = byId.get(slug);
        if (!entry) return [];
        return [{ slug, href: docHref(slug), label: entry.data.navLabel ?? entry.data.title, group: group.label }];
      }),
    }))
    .filter((g) => g.items.length > 0);
  return { groups, flat: groups.flatMap((g) => g.items) };
}
