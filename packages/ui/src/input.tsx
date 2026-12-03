import { Input as BaseInput } from "@base-ui/react/input";
import type { ComponentProps } from "react";
import { cx } from "./cx.ts";

export const inputClass = cx(
  "h-9 w-full min-w-0 rounded-md border border-line bg-raised px-3 text-sm text-fg",
  "transition-[border-color,box-shadow] duration-(--dur-fast) ease-out",
  "hover:border-line-strong focus-visible:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-0",
  "disabled:opacity-50 data-[invalid]:border-danger",
);

export function Input({ className, ...props }: ComponentProps<typeof BaseInput>) {
  return <BaseInput className={cx(inputClass, className as string)} {...props} />;
}
