import { m } from "@octavo/i18n/messages";
import { CheckCircle, type Icon, Info, Warning, WarningOctagon } from "@phosphor-icons/react";

/**
 * Callout kinds; shared by the editor node and the read view (which must not load Tiptap). `label` is a
 * message function: it is called when rendered, in the reader's language.
 */
export const CALLOUT_KINDS = {
  info: { label: m.editor_callout_info, icon: Info },
  tip: { label: m.editor_callout_tip, icon: CheckCircle },
  warning: { label: m.editor_callout_warning, icon: Warning },
  danger: { label: m.editor_callout_danger, icon: WarningOctagon },
} satisfies Record<string, { label: () => string; icon: Icon }>;
export type CalloutKind = keyof typeof CALLOUT_KINDS;

export const calloutKind = (value: unknown): CalloutKind =>
  typeof value === "string" && value in CALLOUT_KINDS ? (value as CalloutKind) : "info";
