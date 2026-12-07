import { m } from "@octavo/i18n/messages";
import { Tooltip } from "@octavo/ui/tooltip";
import { ArrowClockwise, CheckCircle, CloudArrowUp, CloudSlash, WarningCircle } from "@phosphor-icons/react";
import type { SaveStatus } from "./use-autosave.ts";

/** Phones show the icon only; the words stay for screen readers. */
const label = "sr-only sm:not-sr-only";

/**
 * Save indicator for the top bar while editing; announced politely to screen readers.
 * Every state says what happens next: saved, saving, kept offline, or what to click.
 */
export function SaveState({
  status,
  errorMessage,
  onResolve,
  onRetry,
}: {
  status: SaveStatus;
  errorMessage: string | null;
  onResolve: () => void;
  onRetry: () => void;
}) {
  let body: React.ReactNode;
  if (status === "pending" || status === "saving")
    body = (
      <span className="flex items-center gap-1.5 text-subtle">
        <CloudArrowUp size={14} /> <span className={label}>{m.page_save_saving()}</span>
      </span>
    );
  else if (status === "offline")
    body = (
      <Tooltip content={m.page_save_offline_hint()}>
        <span className="flex items-center gap-1.5 text-muted" tabIndex={0}>
          <CloudSlash size={14} /> <span className={label}>{m.page_save_offline()}</span>
        </span>
      </Tooltip>
    );
  else if (status === "conflict")
    body = (
      <button
        type="button"
        onClick={onResolve}
        className="flex items-center gap-1.5 rounded-sm px-1 font-medium text-danger hover:underline"
      >
        <WarningCircle size={14} weight="fill" /> <span className={label}>{m.page_save_not_saved()}</span>
      </button>
    );
  else if (status === "error")
    body = (
      <Tooltip content={errorMessage ?? m.page_save_failed()}>
        <button
          type="button"
          onClick={onRetry}
          className="flex items-center gap-1.5 rounded-sm px-1 font-medium text-danger hover:underline"
        >
          <WarningCircle size={14} weight="fill" /> <span className={label}>{m.page_save_not_saved()}</span>
          <ArrowClockwise size={14} aria-label={m.page_save_retry_aria()} />
        </button>
      </Tooltip>
    );
  else
    body = (
      <span className="flex items-center gap-1.5 text-subtle">
        <CheckCircle size={14} /> <span className={label}>{m.page_save_saved()}</span>
      </span>
    );
  return (
    <span role="status" className="mr-1 text-sm whitespace-nowrap">
      {body}
    </span>
  );
}
