import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import { Check } from "@phosphor-icons/react";
import type { ComponentProps } from "react";
import { cx } from "./cx.ts";

export function Checkbox({ className, ...props }: ComponentProps<typeof BaseCheckbox.Root>) {
  return (
    <BaseCheckbox.Root
      className={cx(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-xs border border-line-strong bg-raised",
        "transition-colors duration-(--dur-fast) ease-out data-[checked]:border-ink data-[checked]:bg-ink",
        className as string,
      )}
      {...props}
    >
      <BaseCheckbox.Indicator className="text-on-ink">
        <Check size={11} weight="bold" />
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  );
}
