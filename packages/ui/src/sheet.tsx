import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { m } from "@octavo/i18n/messages";
import { X } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { cx } from "./cx.ts";

export type SheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  /** Shown before the title in the header row. */
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
};

/** Large modal panel docked to the right (full screen on phones): history, previews, details. */
export function Sheet({ open, onOpenChange, title, icon, children, className }: SheetProps) {
  return (
    <BaseDialog.Root open={open} onOpenChange={(next) => onOpenChange(next)}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-40 bg-overlay transition-opacity duration-(--dur) ease-out data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <BaseDialog.Popup
          className={cx(
            "pop-motion fixed inset-2 z-50 flex flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-pop outline-none md:left-auto md:w-[min(68rem,calc(100vw-1rem))]",
            className,
          )}
        >
          <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
            {icon ? <span className="flex text-muted">{icon}</span> : null}
            <BaseDialog.Title className="flex-1 text-sm font-semibold text-fg">{title}</BaseDialog.Title>
            <BaseDialog.Close
              aria-label={m.ui_close()}
              className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-fg"
            >
              <X size={16} />
            </BaseDialog.Close>
          </div>
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
