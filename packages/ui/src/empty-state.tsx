import type { ReactNode } from "react";
import { cx } from "./cx.ts";

export type EmptyStateProps = {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  /** A small line illustration; defaults to a folded sheet. */
  art?: ReactNode;
  className?: string;
};

function FoldedSheet() {
  return (
    <svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden className="text-line-strong">
      <path
        d="M18 10h20l10 10v32a2 2 0 0 1-2 2H18a2 2 0 0 1-2-2V12a2 2 0 0 1 2-2Z"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path d="M38 10v8a2 2 0 0 0 2 2h8" stroke="currentColor" strokeWidth="1.5" />
      <path d="M23 31h18M23 37h18M23 43h11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M22 31h10" stroke="var(--mark)" strokeWidth="4" strokeLinecap="round" opacity=".7" />
    </svg>
  );
}

/** A display-serif headline of a few words, at most one short line, one action. */
export function EmptyState({ title, description, action, art, className }: EmptyStateProps) {
  return (
    <div className={cx("mx-auto flex max-w-md flex-col items-center px-6 py-16 text-center", className)}>
      {art ?? <FoldedSheet />}
      <h2 className="font-display mt-5 text-2xl text-fg">{title}</h2>
      {description ? <p className="mt-2 text-sm text-muted">{description}</p> : null}
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  );
}
