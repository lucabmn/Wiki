import { Menu as BaseMenu } from "@base-ui/react/menu";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { cx } from "./cx.ts";

export type MenuProps = {
  trigger: ReactElement;
  children: ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  className?: string;
};

export function Menu({ trigger, children, side = "bottom", align = "start", className }: MenuProps) {
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner side={side} align={align} sideOffset={6} className="z-50 outline-none">
          <BaseMenu.Popup
            className={cx(
              "pop-motion min-w-48 rounded-lg border border-line bg-raised p-1 shadow-pop outline-none",
              className,
            )}
          >
            {children}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export type MenuItemProps = ComponentProps<typeof BaseMenu.Item> & { icon?: ReactNode; danger?: boolean };

export function MenuItem({ icon, danger, className, children, ...props }: MenuItemProps) {
  return (
    <BaseMenu.Item
      className={cx(
        "flex h-8 cursor-default items-center gap-2.5 rounded-md px-2 text-sm outline-none select-none",
        "data-[highlighted]:bg-hover data-[disabled]:opacity-45",
        danger ? "text-danger" : "text-fg",
        className as string,
      )}
      {...props}
    >
      {icon ? <span className="flex w-4 justify-center text-muted">{icon}</span> : null}
      {children}
    </BaseMenu.Item>
  );
}

export function MenuSeparator() {
  return <BaseMenu.Separator className="mx-1 my-1 h-px bg-line" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-2 pt-1.5 pb-1 text-xs text-subtle">{children}</div>;
}

export const MenuRadioGroup = BaseMenu.RadioGroup;

export function MenuRadioItem({ className, children, ...props }: ComponentProps<typeof BaseMenu.RadioItem>) {
  return (
    <BaseMenu.RadioItem
      className={cx(
        "flex h-8 cursor-default items-center gap-2.5 rounded-md px-2 text-sm text-fg outline-none select-none data-[highlighted]:bg-hover",
        className as string,
      )}
      {...props}
    >
      <span className="flex w-4 justify-center">
        <BaseMenu.RadioItemIndicator className="size-1.5 rounded-pill bg-fg" />
      </span>
      {children}
    </BaseMenu.RadioItem>
  );
}
