import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { orpc } from "#/lib/orpc.ts";
import { PageTile, placeName } from "./marks.tsx";

type LinkedPage = AppOutputs["page"]["links"]["backlinks"][number];

function LinkList({ title, pages }: { title: string; pages: LinkedPage[] }) {
  const id = useId();
  if (!pages.length) return null;
  return (
    <div>
      <h2 id={id} className="flex items-baseline gap-2 text-sm font-medium text-muted">
        {title}
        <span className="text-xs font-normal text-subtle">{pages.length}</span>
      </h2>
      <ul aria-labelledby={id} className="mt-1.5 flex flex-col">
        {pages.map((p) => (
          <li key={p.id}>
            <Link
              to="/pages/$pageId"
              params={{ pageId: p.id }}
              className="-mx-2 flex min-h-9 items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors duration-(--dur-fast) hover:bg-hover"
            >
              <PageTile page={p} size={18} />
              <span className="min-w-0 flex-1 truncate text-fg">
                {p.icon ? <span className="mr-1.5">{p.icon}</span> : null}
                {p.title || m.common_untitled()}
              </span>
              <span className="hidden max-w-[40%] shrink-0 truncate text-xs text-subtle sm:block">
                {placeName(p)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Pages linking here ("Linked from") and pages this one links to, only those the viewer can read.
 * Renders nothing while loading or when the page has no links. Mount with `<PageLinks pageId={id} />`.
 */
export function PageLinks({ pageId, className }: { pageId: string; className?: string }) {
  const { data } = useQuery(orpc.page.links.queryOptions({ input: { id: pageId } }));
  if (!data || (!data.backlinks.length && !data.outgoing.length)) return null;
  return (
    <section
      aria-label={m.notes_links_aria()}
      className={cx("flex flex-col gap-6 border-t border-line pt-6", className)}
    >
      <LinkList title={m.notes_links_from()} pages={data.backlinks} />
      <LinkList title={m.notes_links_to()} pages={data.outgoing} />
    </section>
  );
}
