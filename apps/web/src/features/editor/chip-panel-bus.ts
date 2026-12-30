import type { ChipKind } from "./chip-doc.ts";

export type ChipTarget =
  /** Into the text; the item's own person or day when the cursor is in a checklist item. */
  { at: "cursor" } | { at: "item"; pos: number } | { at: "chip"; pos: number };

export type ChipRequest = {
  kind: ChipKind;
  target: ChipTarget;
  /** What the panel opens next to; the cursor without one. */
  anchor?: Element;
};

const listeners = new Set<(request: ChipRequest) => void>();

/** Opens the person or date picker of the mounted editor. */
export function openChipPanel(request: ChipRequest) {
  for (const listener of listeners) listener(request);
}

export function onChipPanel(listener: (request: ChipRequest) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
