import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import type { ReactNode } from "react";
import { cx } from "./cx.ts";

export type TabItem<T extends string> = { value: T; label: ReactNode; content: ReactNode };

export type TabsProps<T extends string> = {
  items: ReadonlyArray<TabItem<T>>;
  value?: T;
  defaultValue?: T;
  onValueChange?: (value: T) => void;
  className?: string;
  /** `pills` for a choice inside a screen that already has underline tabs. */
  variant?: "underline" | "pills";
};

/** Underline tabs by default; the active indicator is a marker-yellow rule. */
export function Tabs<T extends string>({
  items,
  value,
  defaultValue,
  onValueChange,
  className,
  variant = "underline",
}: TabsProps<T>) {
  const pills = variant === "pills";
  return (
    <BaseTabs.Root
      value={value}
      defaultValue={defaultValue ?? items[0]?.value}
      onValueChange={(v) => onValueChange?.(v as T)}
      className={className}
    >
      <BaseTabs.List
        className={cx(
          "relative flex",
          pills ? "flex-wrap gap-1.5" : "gap-5 overflow-x-auto border-b border-line [scrollbar-width:none]",
        )}
      >
        {items.map((item) => (
          <BaseTabs.Tab
            key={item.value}
            value={item.value}
            className={cx(
              "h-9 shrink-0 whitespace-nowrap text-sm font-medium text-muted outline-none transition-colors duration-(--dur-fast)",
              "hover:text-fg focus-visible:outline-2",
              pills
                ? "rounded-pill border border-line px-3.5 hover:border-line-strong data-[active]:border-transparent data-[active]:bg-ink data-[active]:text-on-ink [@media(pointer:coarse)]:h-10"
                : "data-[active]:text-fg",
            )}
          >
            {item.label}
          </BaseTabs.Tab>
        ))}
        {pills ? null : (
          <BaseTabs.Indicator className="absolute bottom-0 left-(--active-tab-left) h-0.5 w-(--active-tab-width) bg-mark transition-[left,width] duration-(--dur) ease-out" />
        )}
      </BaseTabs.List>
      {items.map((item) => (
        <BaseTabs.Panel key={item.value} value={item.value} className="pt-5 outline-none">
          {item.content}
        </BaseTabs.Panel>
      ))}
    </BaseTabs.Root>
  );
}
