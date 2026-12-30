import { Toast as BaseToast } from "@base-ui/react/toast";
import { m } from "@octavo/i18n/messages";
import { CheckCircle, WarningCircle, X } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { cx } from "./cx.ts";

/** App-wide toast manager: `toast.add({ title: "Published" })` from anywhere, including non-React code. */
export const toast = BaseToast.createToastManager();

function ToastList() {
  const { toasts } = BaseToast.useToastManager();
  return toasts.map((t) => (
    <BaseToast.Root
      key={t.id}
      toast={t}
      className={cx(
        "pop-motion absolute right-0 bottom-0 z-[calc(10-var(--toast-index))] flex w-[min(22rem,calc(100vw-2rem))] items-start gap-3",
        "rounded-lg border border-line bg-raised p-3 pr-2 shadow-pop",
        "[transform:translateY(calc(var(--toast-index)*-0.6rem))_scale(calc(1-var(--toast-index)*0.04))]",
        "data-[expanded]:[transform:translateY(calc(var(--toast-offset-y)*-1-var(--toast-index)*0.6rem))]",
      )}
    >
      <span className={cx("mt-0.5", t.type === "error" ? "text-danger" : "text-success")}>
        {t.type === "error" ? (
          <WarningCircle size={16} weight="fill" />
        ) : (
          <CheckCircle size={16} weight="fill" />
        )}
      </span>
      <BaseToast.Content className="min-w-0 flex-1">
        <BaseToast.Title className="text-sm font-medium text-fg" />
        <BaseToast.Description className="mt-0.5 text-sm text-muted" />
      </BaseToast.Content>
      {/* Renders only for toasts added with `actionProps`, e.g. Undo. */}
      <BaseToast.Action className="-my-0.5 inline-flex h-7 shrink-0 items-center rounded-sm px-2 text-sm font-medium text-fg hover:bg-hover" />
      <BaseToast.Close
        aria-label={m.ui_dismiss()}
        className="inline-flex size-6 items-center justify-center rounded-sm text-subtle hover:bg-hover hover:text-fg"
      >
        <X size={12} />
      </BaseToast.Close>
    </BaseToast.Root>
  ));
}

/** Render once near the root of the app. */
export function Toaster({ children }: { children?: ReactNode }) {
  return (
    <BaseToast.Provider toastManager={toast} limit={3}>
      {children}
      <BaseToast.Portal>
        <BaseToast.Viewport className="fixed right-4 bottom-4 z-[60] w-[min(22rem,calc(100vw-2rem))]">
          <ToastList />
        </BaseToast.Viewport>
      </BaseToast.Portal>
    </BaseToast.Provider>
  );
}
