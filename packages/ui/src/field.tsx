import { Field as BaseField } from "@base-ui/react/field";
import type { ReactNode } from "react";
import { cx } from "./cx.ts";

export type FieldProps = {
  label: ReactNode;
  description?: ReactNode;
  /** Shown below the control and marks it invalid. */
  error?: ReactNode;
  children: ReactNode;
  className?: string;
  name?: string;
};

/** Label + control + description + error, wired for accessibility by Base UI. */
export function Field({ label, description, error, children, className, name }: FieldProps) {
  return (
    <BaseField.Root name={name} invalid={Boolean(error)} className={cx("flex flex-col gap-1.5", className)}>
      <BaseField.Label className="text-sm font-medium text-fg">{label}</BaseField.Label>
      {children}
      {description && !error ? (
        <BaseField.Description className="text-xs text-muted">{description}</BaseField.Description>
      ) : null}
      {error ? (
        <BaseField.Error match className="text-xs text-danger">
          {error}
        </BaseField.Error>
      ) : null}
    </BaseField.Root>
  );
}

export const FieldControl = BaseField.Control;
