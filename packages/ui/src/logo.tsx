import { cx } from "./cx.ts";

export type LogoProps = {
  /** Mark height in px. */
  size?: number;
  wordmark?: boolean;
  className?: string;
};

/** The folded-sheet "O" mark, optionally with the wordmark. */
export function Logo({ size = 24, wordmark = false, className }: LogoProps) {
  return (
    <span className={cx("inline-flex items-center gap-2 text-fg", className)}>
      <svg
        width={size}
        height={size}
        viewBox="8 8 48 48"
        fill="none"
        role={wordmark ? undefined : "img"}
        aria-label={wordmark ? undefined : "Octavo"}
        aria-hidden={wordmark || undefined}
      >
        <path
          fill="#FFD84A"
          fillRule="evenodd"
          d="M21 8h21l14 14v21c0 7.18-5.82 13-13 13H21C13.82 56 8 50.18 8 43V21C8 13.82 13.82 8 21 8Zm6 14a5 5 0 0 0-5 5v10a5 5 0 0 0 5 5h10a5 5 0 0 0 5-5V22H27Z"
        />
        <path fill="#F0A400" d="M42 8l14 14H46a4 4 0 0 1-4-4V8Z" />
      </svg>
      {wordmark ? (
        <span
          className="font-sans font-semibold tracking-[-0.02em]"
          style={{ fontSize: Math.round(size * 0.78) }}
        >
          Octavo
        </span>
      ) : null}
    </span>
  );
}
