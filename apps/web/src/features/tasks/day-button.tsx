import { Button } from "@octavo/ui/button";
import { cx } from "@octavo/ui/cx";
import { Popover } from "@octavo/ui/popover";
import { CalendarBlank } from "@phosphor-icons/react";
import { useState } from "react";
import { DatePicker } from "./date-picker.tsx";
import { longDay, shortDay } from "./days.ts";

/** A button that shows a day and opens the calendar to pick, change or remove it. */
export function DayButton({
  label,
  placeholder,
  value,
  onChange,
  align = "start",
  className,
}: {
  /** What the day means, for screen readers. */
  label: string;
  /** Shown without a day; only the icon when left out. */
  placeholder?: string;
  value: string | null;
  onChange: (day: string | null) => void;
  align?: "start" | "end";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const pick = (day: string | null) => {
    onChange(day);
    setOpen(false);
  };
  return (
    <Popover
      align={align}
      open={open}
      onOpenChange={setOpen}
      className="p-0"
      trigger={
        <Button
          type="button"
          aria-label={value ? `${label}: ${longDay(value)}` : label}
          className={cx("shrink-0", !value && "text-muted", className)}
        >
          <CalendarBlank size={16} />
          {value ? shortDay(value) : placeholder}
        </Button>
      }
    >
      <DatePicker
        value={value}
        onPick={pick}
        onClear={value ? () => pick(null) : undefined}
        onCancel={() => setOpen(false)}
      />
    </Popover>
  );
}
