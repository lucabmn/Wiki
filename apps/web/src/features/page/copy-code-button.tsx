import { m } from "@octavo/i18n/messages";
import { Check, Copy } from "@phosphor-icons/react";
import { useEffect, useState } from "react";

/** Copies a code block; the label confirms for a moment and is announced to screen readers. */
export function CopyCodeButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      className="code-copy"
      onClick={() => {
        void navigator.clipboard.writeText(code).then(() => setCopied(true));
      }}
    >
      {copied ? <Check size={14} weight="bold" /> : <Copy size={14} />}
      <span aria-live="polite">{copied ? m.common_copied() : m.common_copy()}</span>
    </button>
  );
}
