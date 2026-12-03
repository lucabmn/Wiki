import { cx } from "@octavo/ui/cx";
import type { ReactNode } from "react";

/** Frame of one settings screen: heading, then sections. A description only when it prevents a mistake. */
export function SettingsPage({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="w-full max-w-[760px] px-5 pt-8 pb-20 md:px-10 md:pt-10">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="font-display text-2xl text-fg md:text-3xl">{title}</h1>
          {description ? <p className="mt-2 max-w-prose text-sm text-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </header>
      <div className="mt-8 flex flex-col gap-10">{children}</div>
    </div>
  );
}

/** A titled group inside a settings screen, separated by a rule rather than a card. */
export function SettingsSection({
  title,
  description,
  tone,
  action,
  children,
}: {
  title: string;
  description?: ReactNode;
  /** A small link or button on the right of the heading. */
  action?: ReactNode;
  /** `danger` for irreversible actions such as deleting the workspace. */
  tone?: "danger";
  children: ReactNode;
}) {
  return (
    <section className="border-t border-line pt-6">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className={cx("text-md font-semibold", tone === "danger" ? "text-danger" : "text-fg")}>
          {title}
        </h2>
        {action}
      </div>
      {description ? <p className="mt-1 max-w-prose text-sm text-muted">{description}</p> : null}
      <div className="mt-5">{children}</div>
    </section>
  );
}
