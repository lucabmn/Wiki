import { cx } from "@octavo/ui/cx";
import { type SpaceColor, SpaceTile } from "@octavo/ui/space-tile";
import { Tooltip } from "@octavo/ui/tooltip";
import { Brain, LockKey, PlugsConnected } from "@phosphor-icons/react";

/** Product names for the private area and the AI memory; the marketing site uses the same words. */
export const NOTES_NAME = "My notes";
export const MEMORY_NAME = "AI memory";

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
  return <Mark icon={LockKey} text="Only you" tip="Only you can see this" {...props} />;
}

/** An AI memory entry (also private to its owner). */
export function MemoryMark(props: MarkProps) {
  return <Mark icon={Brain} text={MEMORY_NAME} tip={`${MEMORY_NAME}, only you can see this`} {...props} />;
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
  const tip = isMemory ? `${MEMORY_NAME}, only you can see this` : "Only you can see this";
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
  page.isPrivate ? (page.isMemory ? MEMORY_NAME : NOTES_NAME) : page.spaceName;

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
    <Tooltip content={`${created ? "Written" : "Last changed"} by ${via}`}>
      <span
        className={cx("inline-flex shrink-0 items-center gap-1 rounded-sm text-xs text-subtle", className)}
      >
        <PlugsConnected size={12} aria-hidden />
        via {via}
      </span>
    </Tooltip>
  );
}
