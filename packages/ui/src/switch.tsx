import { Switch as BaseSwitch } from "@base-ui/react/switch";
import type { ComponentProps } from "react";
import { cx } from "./cx.ts";

export function Switch({ className, ...props }: ComponentProps<typeof BaseSwitch.Root>) {
  return (
    <BaseSwitch.Root
      className={cx(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-pill border border-line-strong bg-active p-0.5",
        "transition-colors duration-(--dur-fast) ease-out data-[checked]:border-transparent data-[checked]:bg-ink",
        className as string,
      )}
      {...props}
    >
      <BaseSwitch.Thumb className="size-3.5 rounded-pill bg-fg shadow-sm transition-transform duration-(--dur-fast) ease-out data-[checked]:translate-x-4 data-[checked]:bg-on-ink" />
    </BaseSwitch.Root>
  );
}
