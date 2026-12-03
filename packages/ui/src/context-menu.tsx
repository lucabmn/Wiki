import { ContextMenu as BaseContextMenu } from "@base-ui/react/context-menu";
import type { ReactElement, ReactNode } from "react";
import { cx } from "./cx.ts";

export type ContextMenuProps = {
  /** The element that opens the menu on right click or long press. */
  trigger: ReactElement;
  children: ReactNode;
  className?: string;
  onOpenChange?: (open: boolean) => void;
};

/** Right-click menu. Its items are the regular `MenuItem`/`MenuSeparator` from `./menu.tsx`. */
export function ContextMenu({ trigger, children, className, onOpenChange }: ContextMenuProps) {
  return (
    <BaseContextMenu.Root onOpenChange={onOpenChange}>
      <BaseContextMenu.Trigger render={trigger} />
      <BaseContextMenu.Portal>
        <BaseContextMenu.Positioner className="z-50 outline-none">
          <BaseContextMenu.Popup
            className={cx(
              "pop-motion min-w-48 rounded-lg border border-line bg-raised p-1 shadow-pop outline-none",
              className,
            )}
          >
            {children}
          </BaseContextMenu.Popup>
        </BaseContextMenu.Positioner>
      </BaseContextMenu.Portal>
    </BaseContextMenu.Root>
  );
}
