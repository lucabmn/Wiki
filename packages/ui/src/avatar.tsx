import { Avatar as BaseAvatar } from "@base-ui/react/avatar";
import { cx } from "./cx.ts";

export type AvatarProps = { name: string; src?: string | null; size?: number; className?: string };

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

export function Avatar({ name, src, size = 24, className }: AvatarProps) {
  return (
    <BaseAvatar.Root
      className={cx(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-pill border border-line bg-active align-middle font-semibold text-muted select-none",
        className,
      )}
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.4)) }}
    >
      {src ? <BaseAvatar.Image src={src} alt="" className="size-full object-cover" /> : null}
      <BaseAvatar.Fallback>{initials(name)}</BaseAvatar.Fallback>
    </BaseAvatar.Root>
  );
}
