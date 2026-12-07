import { m } from "@octavo/i18n/messages";
import type { OutlineItem } from "@octavo/core/markdown";
import { cx } from "@octavo/ui/cx";
import { useEffect, useMemo, useState } from "react";

/** Tracks which heading is at the top of the reading area. */
function useActiveHeading(ids: string[]): string | undefined {
  const [active, setActive] = useState<string | undefined>(ids[0]);
  useEffect(() => {
    const elements = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (elements.length === 0) return;
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id);
          else visible.delete(entry.target.id);
        }
        const first = ids.find((id) => visible.has(id));
        if (first) setActive(first);
      },
      { rootMargin: "-56px 0px -65% 0px" },
    );
    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, [ids]);
  return active;
}

/** "On this page": headings with a yellow marker on the one being read. */
export function OutlineRail({ items }: { items: OutlineItem[] }) {
  const key = items.map((i) => i.id).join("|");
  const ids = useMemo(() => (key ? key.split("|") : []), [key]);
  const active = useActiveHeading(ids);
  if (items.length < 2) return null;
  return (
    <nav aria-label={m.page_outline_title()} className="sticky top-20 text-sm">
      <p className="mb-3 text-xs font-medium text-subtle">{m.page_outline_title()}</p>
      <ul className="space-y-0.5 border-l border-line">
        {items.map((item) => (
          <li key={item.id}>
            <a
              href={`#${item.id}`}
              aria-current={item.id === active ? "location" : undefined}
              className={cx(
                "-ml-px block border-l-2 py-1 leading-snug transition-colors",
                item.level === 1 ? "pl-3" : item.level === 2 ? "pl-5" : "pl-7",
                item.id === active ? "border-mark text-fg" : "border-transparent text-muted hover:text-fg",
              )}
            >
              {item.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
