import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Popover as BasePopover } from "@base-ui/react/popover";
import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { CaretRight, Check } from "@phosphor-icons/react";
import { type ComponentProps, type ReactElement, type ReactNode, useRef } from "react";
import { formatShortcut } from "./ui.tsx";

type Side = "top" | "bottom" | "left" | "right";
type Align = "start" | "center" | "end";

const POPUP =
  "pop-motion rounded-lg border border-line bg-raised p-1 shadow-pop outline-none max-h-(--available-height) overflow-y-auto";

/**
 * A menu for editor controls. When an item is chosen its action focuses the text, so focus is not
 * handed back to the trigger; Escape and clicking outside still return it there.
 */
export function EditorMenu({
  trigger,
  children,
  side = "bottom",
  align = "start",
  className,
  open,
  onOpenChange,
}: {
  trigger: ReactElement;
  children: ReactNode;
  side?: Side;
  align?: Align;
  className?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const chosen = useRef(false);
  return (
    <BaseMenu.Root
      open={open}
      onOpenChange={(next, details) => {
        chosen.current = !next && details.reason === "item-press";
        onOpenChange?.(next);
      }}
    >
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className="z-50 outline-none"
        >
          <BaseMenu.Popup className={cx(POPUP, "min-w-52", className)} finalFocus={() => !chosen.current}>
            {children}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

const ITEM =
  "flex h-8 cursor-default items-center gap-2.5 rounded-md px-2 text-sm text-fg outline-none select-none data-[highlighted]:bg-hover data-[disabled]:opacity-45";

export type EditorMenuItemProps = ComponentProps<typeof BaseMenu.Item> & {
  icon?: ReactNode;
  checked?: boolean;
  shortcut?: string;
  danger?: boolean;
};

export function EditorMenuItem({
  icon,
  checked,
  shortcut,
  danger,
  className,
  children,
  ...props
}: EditorMenuItemProps) {
  return (
    <BaseMenu.Item className={cx(ITEM, danger && "text-danger", className as string)} {...props}>
      {icon ? (
        <span className={cx("flex w-4 shrink-0 justify-center", danger ? "text-danger" : "text-muted")}>
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut ? (
        <span className="menu-shortcut text-xs text-subtle">{formatShortcut(shortcut)}</span>
      ) : null}
      {checked ? (
        <Check size={14} weight="bold" className="text-fg" aria-label={m.editor_menu_current_aria()} />
      ) : null}
    </BaseMenu.Item>
  );
}

export function EditorMenuSeparator() {
  return <BaseMenu.Separator className="mx-1 my-1 h-px bg-line" />;
}

export function EditorMenuLabel({ children }: { children: ReactNode }) {
  return (
    <BaseMenu.Group>
      <BaseMenu.GroupLabel className="px-2 pt-1.5 pb-1 text-xs text-subtle">{children}</BaseMenu.GroupLabel>
    </BaseMenu.Group>
  );
}

/** A nested menu (for example "Turn into" in the block menu). */
export function EditorSubmenu({
  label,
  icon,
  children,
}: {
  label: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <BaseMenu.SubmenuRoot>
      <BaseMenu.SubmenuTrigger className={cx(ITEM, "data-[popup-open]:bg-hover")}>
        {icon ? <span className="flex w-4 shrink-0 justify-center text-muted">{icon}</span> : null}
        <span className="flex-1">{label}</span>
        <CaretRight size={12} className="text-subtle" />
      </BaseMenu.SubmenuTrigger>
      <BaseMenu.Portal>
        <BaseMenu.Positioner sideOffset={4} collisionPadding={8} className="z-50 outline-none">
          <BaseMenu.Popup className={cx(POPUP, "min-w-48")}>{children}</BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.SubmenuRoot>
  );
}

/** A popover for editor controls (colours, table size, links); focus handling as in `EditorMenu`. */
export function EditorPopover({
  trigger,
  children,
  open,
  onOpenChange,
  side = "bottom",
  align = "start",
  className,
  returnFocus,
  initialFocus,
}: {
  trigger: ReactElement;
  children: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  side?: Side;
  align?: Align;
  className?: string;
  /** False after an action that moved focus into the text itself. */
  returnFocus: () => boolean;
  initialFocus?: ComponentProps<typeof BasePopover.Popup>["initialFocus"];
}) {
  return (
    <BasePopover.Root open={open} onOpenChange={(next) => onOpenChange(next)}>
      <BasePopover.Trigger render={trigger} />
      <BasePopover.Portal>
        <BasePopover.Positioner
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className="z-50"
        >
          <BasePopover.Popup
            className={cx(
              "pop-motion rounded-lg border border-line bg-raised shadow-pop outline-none",
              className,
            )}
            finalFocus={returnFocus}
            initialFocus={initialFocus}
          >
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}
