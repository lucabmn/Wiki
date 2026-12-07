import { MEMORY_KINDS } from "@octavo/core/memory-kinds";
import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { Menu, MenuRadioGroup, MenuRadioItem, MenuSeparator } from "@octavo/ui/menu";
import {
  CaretDown,
  CircleDashed,
  Handshake,
  type Icon,
  IdentificationCard,
  ListNumbers,
  Pulse,
  Signpost,
  SlidersHorizontal,
  Warning,
} from "@phosphor-icons/react";
import { type KeyboardEvent, useRef } from "react";
import type { MemoryKind, MemoryKindFilter } from "./memory-params.ts";

/** One icon and one accent per kind; the accent is never the only signal (icon and label go with it). */
const KIND_STYLE: Record<MemoryKindFilter, { icon: Icon; color: string }> = {
  preference: { icon: SlidersHorizontal, color: "var(--space-iris)" },
  fact: { icon: IdentificationCard, color: "var(--space-teal)" },
  decision: { icon: Signpost, color: "var(--space-moss)" },
  status: { icon: Pulse, color: "var(--space-sky)" },
  pitfall: { icon: Warning, color: "var(--space-coral)" },
  howto: { icon: ListNumbers, color: "var(--space-amber)" },
  handoff: { icon: Handshake, color: "var(--space-plum)" },
  untyped: { icon: CircleDashed, color: "var(--fg-subtle)" },
};

/** The names shown in the app; `MEMORY_KIND_INFO` in core keeps the English ones the AI gets. */
const KIND_LABEL: Record<MemoryKindFilter, () => string> = {
  preference: m.notes_kind_preference,
  fact: m.notes_kind_fact,
  decision: m.notes_kind_decision,
  status: m.notes_kind_status,
  pitfall: m.notes_kind_pitfall,
  howto: m.notes_kind_howto,
  handoff: m.notes_kind_handoff,
  untyped: m.notes_kind_untyped,
};

export const kindLabel = (kind: MemoryKindFilter) => KIND_LABEL[kind]();

/** Accent mixed towards the text colour, so it reads on light and dark panels alike. */
const ink = (kind: MemoryKindFilter) => `color-mix(in oklab, ${KIND_STYLE[kind].color} 78%, var(--fg))`;
const tint = (kind: MemoryKindFilter, amount = 15) =>
  `color-mix(in oklab, ${KIND_STYLE[kind].color} ${amount}%, transparent)`;

export function KindIcon({
  kind,
  size = 14,
  className,
  tinted = true,
}: {
  kind: MemoryKindFilter;
  size?: number;
  className?: string;
  tinted?: boolean;
}) {
  const Glyph = KIND_STYLE[kind].icon;
  return (
    <Glyph
      size={size}
      weight="bold"
      aria-hidden
      className={cx("shrink-0", className)}
      style={tinted ? { color: ink(kind) } : undefined}
    />
  );
}

/** The kind tile that sits on the timeline rail. */
export function KindMarker({ kind, className }: { kind: MemoryKindFilter; className?: string }) {
  return (
    <span
      aria-hidden
      className={cx("relative flex size-7 items-center justify-center rounded-md", className)}
      style={{ background: `linear-gradient(${tint(kind)}, ${tint(kind)}), var(--bg-panel)` }}
    >
      <KindIcon kind={kind} size={15} />
    </span>
  );
}

const NO_KIND = "none";

/** The kind label of an entry, which is also the control to change it. */
export function KindMenu({
  kind,
  title,
  onChange,
}: {
  kind: MemoryKind | null;
  title: string;
  onChange: (kind: MemoryKind | null) => void;
}) {
  const current: MemoryKindFilter = kind ?? "untyped";
  return (
    <Menu
      align="start"
      className="min-w-44"
      trigger={
        <button
          type="button"
          aria-label={m.notes_kind_menu_aria({ kind: kindLabel(current), title })}
          className={cx(
            "relative z-10 -mx-1 inline-flex h-6 items-center gap-1 rounded-sm px-1 text-xs font-medium",
            "transition-colors duration-(--dur-fast) hover:bg-active data-[popup-open]:bg-active",
            "after:absolute after:-inset-x-1 after:-inset-y-2",
            kind ? "" : "text-subtle hover:text-muted",
          )}
          style={kind ? { color: ink(kind) } : undefined}
        >
          {kindLabel(current)}
          <CaretDown size={10} weight="bold" aria-hidden className="opacity-60" />
        </button>
      }
    >
      <MenuRadioGroup
        value={kind ?? NO_KIND}
        onValueChange={(value: string) => {
          const next = value === NO_KIND ? null : (value as MemoryKind);
          if (next !== kind) onChange(next);
        }}
      >
        {MEMORY_KINDS.map((k) => (
          <MenuRadioItem key={k} value={k}>
            <KindIcon kind={k} />
            {kindLabel(k)}
          </MenuRadioItem>
        ))}
        <MenuSeparator />
        <MenuRadioItem value={NO_KIND} className="text-muted">
          <KindIcon kind="untyped" />
          {m.notes_kind_none()}
        </MenuRadioItem>
      </MenuRadioGroup>
    </Menu>
  );
}

export type KindChip = { value: MemoryKindFilter | null; count: number };

/** Single-select filter chips: a radio group, arrow keys move between them. */
export function KindChips({
  chips,
  value,
  onChange,
  className,
}: {
  chips: KindChip[];
  value: MemoryKindFilter | null;
  onChange: (value: MemoryKindFilter | null) => void;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>("[role=radio]") ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : (index + step + buttons.length) % buttons.length;
    const target = buttons[next];
    if (!target) return;
    target.focus();
    target.click();
  };
  return (
    <div
      ref={ref}
      role="radiogroup"
      aria-label={m.notes_kind_filter_aria()}
      onKeyDown={onKeyDown}
      className={cx("flex gap-1.5", className)}
    >
      {chips.map((chip) => {
        const checked = chip.value === value;
        return (
          <button
            key={chip.value ?? "all"}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(chip.value)}
            className={cx(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-pill border px-3 text-sm whitespace-nowrap",
              "transition-[background-color,border-color,color] duration-(--dur-fast) ease-out",
              "[@media(pointer:coarse)]:h-10",
              checked
                ? "border-transparent bg-ink text-on-ink"
                : "border-line text-muted hover:border-line-strong hover:bg-hover hover:text-fg",
            )}
          >
            {chip.value ? <KindIcon kind={chip.value} tinted={!checked} /> : null}
            {chip.value ? kindLabel(chip.value) : m.notes_kind_all()}
            <span className={cx("tabular-nums", checked ? "opacity-60" : "text-subtle")}>{chip.count}</span>
          </button>
        );
      })}
    </div>
  );
}
