import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { Check, Copy } from "@phosphor-icons/react";
import { useEffect, useId, useState } from "react";

function useCopied() {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);
  return [copied, setCopied] as const;
}

/** A copy button whose label confirms the copy for a moment; the change is announced to screen readers. */
export function CopyButton({
  value,
  label,
  className,
}: {
  value: string;
  label: string;
  className?: string;
}) {
  const [copied, setCopied] = useCopied();
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      className={cx(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-line bg-raised px-2.5 text-xs font-medium text-fg",
        "transition-colors duration-(--dur-fast) ease-out hover:border-line-strong hover:bg-hover",
        className,
      )}
      onClick={() => {
        setFailed(false);
        navigator.clipboard.writeText(value).then(
          () => setCopied(true),
          () => setFailed(true),
        );
      }}
    >
      {copied ? <Check size={14} weight="bold" aria-hidden /> : <Copy size={14} aria-hidden />}
      <span role="status">
        {copied ? m.common_copied() : failed ? m.integrations_copy_failed() : m.common_copy()}
      </span>
    </button>
  );
}

/** A labelled value people paste somewhere else: the MCP URL, a key, a URL for a form field. */
export function CopyField({
  label,
  value,
  secret,
  hideLabel,
}: {
  label: string;
  value: string;
  secret?: boolean;
  /** Keep the label for screen readers only, when the surrounding text already says what this is. */
  hideLabel?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={hideLabel ? "sr-only" : "text-sm font-medium text-fg"}>
        {label}
      </label>
      <div className="flex min-w-0 items-center gap-2">
        <input
          id={id}
          readOnly
          value={value}
          spellCheck={false}
          onFocus={(e) => e.currentTarget.select()}
          className={cx(
            "h-9 w-full min-w-0 rounded-md border border-line bg-panel px-3 font-mono text-sm text-fg",
            "focus-visible:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-0",
            secret && "tracking-tight",
          )}
        />
        <CopyButton value={value} label={m.integrations_copy_named({ label })} className="h-9" />
      </div>
    </div>
  );
}

/** A command or config file with its own copy button. */
export function CodeSnippet({ code, label }: { code: string; label: string }) {
  return (
    <figure className="relative min-w-0 rounded-md border border-line bg-panel">
      <figcaption className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5 text-xs text-muted">
        {label}
        <CopyButton value={code} label={m.integrations_copy_named({ label })} className="h-7" />
      </figcaption>
      <pre className="overflow-x-auto px-3 py-2.5 font-mono text-xs leading-relaxed text-fg">
        <code>{code}</code>
      </pre>
    </figure>
  );
}
