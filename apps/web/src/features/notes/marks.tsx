import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { type SpaceColor, SpaceTile } from "@octavo/ui/space-tile";
import { Tooltip } from "@octavo/ui/tooltip";
import { Brain, LockKey, PlugsConnected } from "@phosphor-icons/react";
import { dateTimeFormat } from "#/lib/format.ts";

/** Plum is the identity of everything only its owner can see. */
const PRIVATE_TINT = "text-[var(--space-plum)]";

type MarkProps = {
  /** Icon size in px. */
  size?: number;
  /** Show the word next to the icon (headers, meta lines); icon only in dense rows. */
  label?: boolean;
  className?: string;
};

function Mark({
  icon: Icon,
  text,
  tip,
  size = 14,
  label,
  className,
}: MarkProps & { icon: typeof LockKey; text: string; tip: string }) {
  return (
    <Tooltip content={tip}>
      <span
        role="img"
        aria-label={tip}
        className={cx(
          "inline-flex shrink-0 items-center gap-1 rounded-sm",
          PRIVATE_TINT,
          label && "text-xs font-medium",
          className,
        )}
      >
        <Icon size={size} weight="bold" aria-hidden />
        {label ? <span aria-hidden>{text}</span> : null}
      </span>
    </Tooltip>
  );
}

/** "Only you": the one marker for anything in the private area. */
export function PrivateMark(props: MarkProps) {
  return <Mark icon={LockKey} text={m.notes_mark_private()} tip={m.notes_mark_private_tip()} {...props} />;
}

/** An AI memory entry (also private to its owner). */
export function MemoryMark(props: MarkProps) {
  return <Mark icon={Brain} text={m.nav_memory()} tip={m.notes_mark_memory_tip()} {...props} />;
}

/** The marker that fits a page: memory, private note, or nothing for shared pages. */
export function PageMark({
  isPrivate,
  isMemory,
  ...props
}: MarkProps & { isPrivate: boolean; isMemory?: boolean }) {
  if (isMemory) return <MemoryMark {...props} />;
  if (isPrivate) return <PrivateMark {...props} />;
  return null;
}

/** The tile of a private page, in the place where shared pages show their space tile. */
export function PrivateTile({
  isMemory,
  size = 20,
  className,
}: {
  isMemory?: boolean;
  size?: number;
  className?: string;
}) {
  const Icon = isMemory ? Brain : LockKey;
  const tip = isMemory ? m.notes_mark_memory_tip() : m.notes_mark_private_tip();
  return (
    <Tooltip content={tip}>
      <span
        role="img"
        aria-label={tip}
        className={cx("inline-flex shrink-0 items-center justify-center", PRIVATE_TINT, className)}
        style={{
          width: size,
          height: size,
          borderRadius: Math.max(4, Math.round(size * 0.28)),
          background: "color-mix(in oklab, var(--space-plum) 18%, transparent)",
        }}
      >
        <Icon size={Math.round(size * 0.62)} weight="fill" aria-hidden />
      </span>
    </Tooltip>
  );
}

type TiledPage = {
  isPrivate: boolean;
  isMemory?: boolean;
  spaceColor: SpaceColor;
  spaceIcon: string;
};

/** Space tile for shared pages, the private tile for the person's own notes and memory. */
export function PageTile({
  page,
  size = 20,
  className,
}: {
  page: TiledPage;
  size?: number;
  className?: string;
}) {
  return page.isPrivate ? (
    <PrivateTile isMemory={page.isMemory} size={size} className={className} />
  ) : (
    <SpaceTile color={page.spaceColor} icon={page.spaceIcon} size={size} className={className} />
  );
}

/** Where a page lives, as shown next to it: the space name, or the private area. */
export const placeName = (page: { isPrivate: boolean; isMemory?: boolean; spaceName: string }) =>
  page.isPrivate ? (page.isMemory ? m.nav_memory() : m.nav_notes()) : page.spaceName;

export type AiProvenance = {
  /** The last AI client that wrote it; kept when a person edits it later. */
  aiEditedVia: string | null;
  aiEditedAt: Date | string | null;
  createdVia: string | null;
  updatedVia: string | null;
  updatedAt: Date | string;
};

const longDate = (d: Date) => dateTimeFormat({ day: "numeric", month: "short", year: "numeric" }).format(d);

/**
 * "Written by Claude", "Edited by Claude", with "· edited by you" once a person changed it after the AI did.
 * `editor`: the name of who made that later change; left out when it was the viewer ("you"). Null when no AI
 * client ever wrote it.
 */
export function aiProvenance(item: AiProvenance, editor?: string): { text: string; label: string } | null {
  if (!item.aiEditedVia) return null;
  const verb = item.createdVia === item.aiEditedVia ? "written" : "edited";
  // "AI" is the server's stand-in for a client without a name.
  const client = item.aiEditedVia === "AI" ? m.notes_ai_client_unnamed() : item.aiEditedVia;
  const at = item.aiEditedAt ? new Date(item.aiEditedAt) : null;
  // The AI's write bumps `updatedAt` as well; a later person edit leaves `updatedVia` empty.
  const personAfter =
    !item.updatedVia && at !== null && new Date(item.updatedAt).getTime() - at.getTime() > 1000;
  const after = !personAfter ? "none" : editor === undefined ? "you" : "other";
  const text = m.notes_ai_text({ client, editor: editor ?? "", verb, after });
  const label = m.notes_ai_label({
    client,
    editor: editor ?? "",
    date: at ? longDate(at) : "",
    verb,
    detail: !at ? "undated" : after === "none" ? "dated" : after,
  });
  return { text, label };
}

/**
 * The AI transparency mark (EU AI Act Art. 50): visible text, never only an icon or a tooltip. Renders
 * nothing for content no AI client wrote.
 */
export function AiMark({
  item,
  editor,
  className,
}: {
  item: AiProvenance;
  editor?: string;
  className?: string;
}) {
  const provenance = aiProvenance(item, editor);
  if (!provenance) return null;
  return (
    <Tooltip content={provenance.label}>
      <span
        className={cx("inline-flex min-w-0 items-center gap-1 rounded-sm text-xs text-subtle", className)}
      >
        <PlugsConnected size={12} aria-hidden className="shrink-0" />
        <span aria-hidden className="truncate">
          {provenance.text}
        </span>
        <span className="sr-only">{provenance.label}</span>
      </span>
    </Tooltip>
  );
}

/** "via Claude": which AI client wrote or last changed something. Nothing when written in the app. */
export function ViaMark({
  via,
  created,
  className,
}: {
  via: string | null | undefined;
  /** Phrase the tooltip as "written by" instead of "last changed by". */
  created?: boolean;
  className?: string;
}) {
  if (!via) return null;
  return (
    <Tooltip
      content={created ? m.notes_via_written_tip({ client: via }) : m.notes_via_changed_tip({ client: via })}
    >
      <span
        className={cx("inline-flex shrink-0 items-center gap-1 rounded-sm text-xs text-subtle", className)}
      >
        <PlugsConnected size={12} aria-hidden />
        {m.notes_via({ client: via })}
      </span>
    </Tooltip>
  );
}
