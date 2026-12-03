import { CheckCircle, Info, Warning, WarningOctagon } from "@phosphor-icons/react";

/** Callout kinds; shared by the editor node and the read view (which must not load Tiptap). */
export const CALLOUT_KINDS = {
  info: { label: "Info", icon: Info },
  tip: { label: "Tip", icon: CheckCircle },
  warning: { label: "Warning", icon: Warning },
  danger: { label: "Danger", icon: WarningOctagon },
} as const;
export type CalloutKind = keyof typeof CALLOUT_KINDS;

export const calloutKind = (value: unknown): CalloutKind =>
  typeof value === "string" && value in CALLOUT_KINDS ? (value as CalloutKind) : "info";
