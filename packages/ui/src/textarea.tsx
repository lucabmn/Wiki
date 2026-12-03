import type { ComponentProps } from "react";
import { cx } from "./cx.ts";
import { inputClass } from "./input.tsx";

export function Textarea({ className, rows = 4, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      rows={rows}
      className={cx(
        inputClass,
        "h-auto resize-y py-2 leading-relaxed [field-sizing:content] min-h-20",
        className,
      )}
      {...props}
    />
  );
}
