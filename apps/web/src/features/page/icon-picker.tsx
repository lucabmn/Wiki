import { m } from "@octavo/i18n/messages";
import { Popover } from "@octavo/ui/popover";
import { Smiley } from "@phosphor-icons/react";
import { useState } from "react";
import { EmojiGrid } from "../editor/emoji-grid.tsx";

/** Emoji icon for a page: search a set of common picks, paste any emoji, or remove it. */
export function IconPicker({
  icon,
  onChange,
}: {
  icon: string | null;
  onChange: (icon: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const pick = (value: string | null) => {
    onChange(value);
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      side="bottom"
      align="start"
      trigger={
        icon ? (
          <button
            type="button"
            aria-label={m.page_icon_change_aria()}
            className="-ml-1 rounded-md px-1 text-5xl leading-none hover:bg-hover"
          >
            {icon}
          </button>
        ) : (
          <button
            type="button"
            className="-ml-2 inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-sm text-subtle hover:bg-hover hover:text-fg"
          >
            <Smiley size={16} /> {m.page_icon_add()}
          </button>
        )
      }
    >
      <EmojiGrid selected={icon} onPick={pick} />
      {icon ? (
        <button
          type="button"
          onClick={() => pick(null)}
          className="mt-2 h-8 w-full rounded-md text-sm text-muted hover:bg-hover hover:text-fg"
        >
          {m.page_icon_remove()}
        </button>
      ) : null}
    </Popover>
  );
}
