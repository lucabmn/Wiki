import type { OutlineItem } from "@octavo/core/markdown";
import { IconButton } from "@octavo/ui/icon-button";
import { Popover } from "@octavo/ui/popover";
import { ListDashes } from "@phosphor-icons/react";
import { useState } from "react";

/** "On this page" where the right rail has no room (below 1440 px). */
export function OutlinePopover({ items }: { items: OutlineItem[] }) {
  const [open, setOpen] = useState(false);
  if (items.length < 2) return null;
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="end"
      className="max-h-[60vh] w-64 overflow-y-auto"
      trigger={
        <IconButton label="On this page" className="min-[1440px]:hidden">
          <ListDashes size={18} />
        </IconButton>
      }
    >
      <nav aria-label="On this page">
        <p className="mb-2 text-xs font-medium text-subtle">On this page</p>
        <ul className="space-y-0.5 text-sm">
          {items.map((item) => (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                onClick={() => setOpen(false)}
                className="block rounded-md py-1 pr-2 text-muted hover:bg-hover hover:text-fg"
                style={{ paddingLeft: `${(item.level - 1) * 12 + 8}px` }}
              >
                {item.text}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </Popover>
  );
}
