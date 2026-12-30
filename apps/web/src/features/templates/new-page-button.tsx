import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Menu, MenuItem } from "@octavo/ui/menu";
import { CaretDown, Layout, Plus } from "@phosphor-icons/react";
import { useState } from "react";
import { NewFromTemplateDialog } from "./new-from-template-lazy.tsx";

/** "New page" starts an empty page in one click; the caret next to it starts from a template. */
export function NewPageButton({
  spaceId,
  disabled,
  onCreate,
}: {
  spaceId: string;
  disabled: boolean;
  onCreate: () => void;
}) {
  const [picking, setPicking] = useState(false);
  return (
    <>
      <div className="inline-flex">
        <Button variant="primary" className="rounded-r-none!" disabled={disabled} onClick={onCreate}>
          <Plus size={16} />
          {m.space_new_page()}
        </Button>
        <Menu
          align="end"
          trigger={
            <Button
              variant="primary"
              aria-label={m.templates_more_ways()}
              className="ml-px rounded-l-none! px-2.5! [@media(pointer:coarse)]:min-w-10"
              disabled={disabled}
            >
              <CaretDown size={12} weight="bold" aria-hidden />
            </Button>
          }
        >
          <MenuItem icon={<Layout size={16} />} onClick={() => setPicking(true)}>
            {m.templates_from_template()}
          </MenuItem>
        </Menu>
      </div>
      {picking ? <NewFromTemplateDialog spaceId={spaceId} onClose={() => setPicking(false)} /> : null}
    </>
  );
}
