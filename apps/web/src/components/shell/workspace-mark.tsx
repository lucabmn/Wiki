import { cx } from "@octavo/ui/cx";

/** A workspace's picture in a rounded tile; without one, the first letter of its name. */
export function WorkspaceMark({
  name,
  logo,
  size = 28,
  className,
}: {
  name: string;
  logo?: string | null | undefined;
  size?: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cx(
        "flex shrink-0 items-center justify-center overflow-hidden border border-line bg-panel font-semibold text-muted select-none",
        size > 24 ? "rounded-md" : "rounded-xs",
        className,
      )}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.42)) }}
    >
      {logo ? (
        <img src={logo} alt="" className="size-full object-contain" />
      ) : (
        name.trim().slice(0, 1).toUpperCase()
      )}
    </span>
  );
}
