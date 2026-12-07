import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { cx } from "@octavo/ui/cx";
import {
  ArrowUpRight,
  Brain,
  type Icon,
  LockKey,
  PencilSimpleLine,
  Power,
  Prohibit,
} from "@phosphor-icons/react";
import { createElement, useId } from "react";
import { docsLink } from "#/lib/docs.ts";

const POINTS: { id: string; icon: Icon; text: () => string }[] = [
  { id: "private", icon: LockKey, text: m.notes_opt_in_point_private },
  { id: "control", icon: PencilSimpleLine, text: m.notes_opt_in_point_control },
  { id: "training", icon: Prohibit, text: m.notes_opt_in_point_training },
  { id: "off", icon: Power, text: m.notes_opt_in_point_off },
];

export const PRIVACY_DOCS = docsLink("connect-ai/memory-privacy/");

/**
 * The first visit while the person has not decided: what turning memory on means, and the choice. `compact`
 * when entries exist already (made before, or imported), so the list stays in view below it.
 */
export function MemoryOptIn({
  compact,
  pending,
  onChoose,
  className,
}: {
  compact?: boolean;
  pending?: boolean;
  onChoose: (on: boolean) => void;
  className?: string;
}) {
  const titleId = useId();
  const title = compact ? m.notes_opt_in_title_compact() : m.notes_opt_in_title();
  return (
    <section
      aria-labelledby={titleId}
      className={cx(
        compact
          ? "rounded-xl border border-line bg-raised px-4 py-4 sm:px-5"
          : "mx-auto flex max-w-md flex-col items-center px-2 py-10 text-center md:py-14",
        className,
      )}
    >
      {compact ? null : (
        <span className="flex size-14 items-center justify-center rounded-xl bg-[color-mix(in_oklab,var(--space-plum)_16%,transparent)] text-[var(--space-plum)]">
          <Brain size={30} weight="duotone" aria-hidden />
        </span>
      )}
      <h2 id={titleId} className={cx("font-display text-fg", compact ? "text-lg" : "mt-5 text-2xl")}>
        {title}
      </h2>
      <ul
        className={cx(
          "grid gap-x-6 gap-y-2.5 text-sm text-muted",
          compact ? "mt-3 sm:grid-cols-2" : "mt-6 w-full max-w-xs text-left",
        )}
      >
        {POINTS.map((point) => (
          <li key={point.id} className="flex items-center gap-2.5">
            {createElement(point.icon, { size: 16, "aria-hidden": true, className: "shrink-0 text-subtle" })}
            {point.text()}
          </li>
        ))}
      </ul>
      <div className={cx("flex flex-wrap items-center gap-2", compact ? "mt-4" : "mt-8 justify-center")}>
        <Button
          variant="primary"
          disabled={pending}
          onClick={() => onChoose(true)}
          className="[@media(pointer:coarse)]:h-10"
        >
          {m.notes_opt_in_turn_on()}
        </Button>
        <Button
          variant="ghost"
          disabled={pending}
          onClick={() => onChoose(false)}
          className="[@media(pointer:coarse)]:h-10"
        >
          {m.notes_opt_in_not_now()}
        </Button>
        <a
          href={PRIVACY_DOCS}
          target="_blank"
          rel="noreferrer"
          className={cx(
            "inline-flex h-9 items-center gap-1 rounded-md px-2 text-sm text-muted underline-offset-2 hover:text-fg hover:underline [@media(pointer:coarse)]:h-10",
            compact && "sm:ml-auto",
          )}
        >
          {m.notes_opt_in_privacy_link()}
          <ArrowUpRight size={12} aria-hidden />
          <span className="sr-only">{m.notes_opt_in_privacy_link_hint()}</span>
        </a>
      </div>
    </section>
  );
}
