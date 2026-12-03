import { Select as BaseSelect } from "@base-ui/react/select";
import { CaretUpDown, Check } from "@phosphor-icons/react";
import { cx } from "./cx.ts";
import { inputClass } from "./input.tsx";

export type SelectOption<T extends string> = { value: T; label: string };

export type SelectProps<T extends string> = {
  value: T;
  onValueChange: (value: T) => void;
  options: ReadonlyArray<SelectOption<T>>;
  className?: string;
  disabled?: boolean;
  "aria-label"?: string;
};

export function Select<T extends string>({
  value,
  onValueChange,
  options,
  className,
  disabled,
  ...rest
}: SelectProps<T>) {
  return (
    <BaseSelect.Root
      value={value}
      onValueChange={(v) => v !== null && onValueChange(v as T)}
      items={options}
      disabled={disabled}
    >
      <BaseSelect.Trigger
        className={cx(inputClass, "flex items-center justify-between gap-2 text-left", className)}
        {...rest}
      >
        <BaseSelect.Value />
        <BaseSelect.Icon className="text-subtle">
          <CaretUpDown size={14} />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner sideOffset={6} className="z-50 outline-none">
          <BaseSelect.Popup className="pop-motion min-w-(--anchor-width) rounded-lg border border-line bg-raised p-1 shadow-pop outline-none">
            <BaseSelect.List>
              {options.map((option) => (
                <BaseSelect.Item
                  key={option.value}
                  value={option.value}
                  className="flex h-8 cursor-default items-center gap-2 rounded-md pl-2 pr-3 text-sm text-fg outline-none select-none data-[highlighted]:bg-hover"
                >
                  <BaseSelect.ItemIndicator className="w-4 text-fg">
                    <Check size={14} weight="bold" />
                  </BaseSelect.ItemIndicator>
                  <BaseSelect.ItemText className="col-start-2">{option.label}</BaseSelect.ItemText>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
