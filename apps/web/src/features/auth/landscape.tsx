import { type CSSProperties, useId } from "react";
import { type RidgeSpec, ridge } from "./ridges.ts";

/**
 * The layered ridge scene (DESIGN.md › The landscape): six ridgelines from pale far to dark near, haze in
 * the valleys, a low sun, film grain. Dusk on the dark theme, daybreak on the light one, switched by the
 * document's color-scheme through `light-dark()`, so SSR needs no theme knowledge.
 */

const W = 1000;

const SCENES = {
  // Portrait panel beside the auth form: tall sky for the dictionary entry, ridges in the lower half.
  panel: {
    height: 1400,
    sun: { cx: 720, cy: 808, r: 18 },
    specs: [
      {
        seed: 11,
        base: 860,
        amplitude: 110,
        forms: 4,
        sharpness: 0.45,
        detail: 0.07,
        bumps: [[0.16, 0.08, 90]],
      },
      { seed: 27, base: 930, amplitude: 86, forms: 5, sharpness: 0.35, detail: 0.08, tilt: -40 },
      {
        seed: 5,
        base: 1000,
        amplitude: 70,
        forms: 4,
        sharpness: 0.3,
        detail: 0.08,
        bumps: [[0.84, 0.1, 40]],
      },
      { seed: 91, base: 1080, amplitude: 56, forms: 3, sharpness: 0.12, detail: 0.05, tilt: 30 },
      { seed: 8, base: 1170, amplitude: 40, forms: 3, sharpness: 0, detail: 0.04, bumps: [[0.2, 0.2, 70]] },
      { seed: 64, base: 1260, amplitude: 30, forms: 3, sharpness: 0, detail: 0.03, bumps: [[0.8, 0.24, 80]] },
    ],
  },
  // Thin band (small screens): only the near ridges against a short sky.
  band: {
    height: 220,
    sun: null,
    specs: [
      { seed: 5, base: 110, amplitude: 40, forms: 4, sharpness: 0.3, detail: 0.08 },
      { seed: 91, base: 140, amplitude: 30, forms: 3, sharpness: 0.12, detail: 0.05, tilt: 20 },
      { seed: 8, base: 170, amplitude: 22, forms: 3, sharpness: 0, detail: 0.04, bumps: [[0.2, 0.2, 30]] },
      { seed: 64, base: 196, amplitude: 16, forms: 3, sharpness: 0, detail: 0.03, bumps: [[0.8, 0.24, 30]] },
    ],
  },
} satisfies Record<
  string,
  { height: number; sun: { cx: number; cy: number; r: number } | null; specs: RidgeSpec[] }
>;

type SceneName = keyof typeof SCENES;

const built = Object.fromEntries(
  Object.entries(SCENES).map(([name, scene]) => {
    const first = 7 - scene.specs.length;
    const ridges = scene.specs.map((spec, i) => ({ ...ridge(spec, W, scene.height), n: first + i }));
    const hazes = ridges.slice(1).map((next) => ({ y: next.top - 70, h: next.bottom - next.top + 74 }));
    return [name, { ...scene, ridges, hazes }];
  }),
) as Record<
  SceneName,
  (typeof SCENES)[SceneName] & {
    ridges: Array<ReturnType<typeof ridge> & { n: number }>;
    hazes: Array<{ y: number; h: number }>;
  }
>;

// Daybreak (light) and dusk (dark) palettes from tokens.css.
const palette = {
  "--l-sky-top": "light-dark(var(--sky-top), var(--dusk-sky-top))",
  "--l-sky-mid":
    "light-dark(color-mix(in oklab, var(--sky-top) 55%, var(--sky-low)), color-mix(in oklab, var(--dusk-sky-top) 86%, var(--dusk-sky-low)))",
  "--l-sky-low": "light-dark(var(--sky-low), var(--dusk-sky-low))",
  "--l-haze":
    "light-dark(color-mix(in oklab, var(--sky-low) 45%, var(--sky-top)), color-mix(in oklab, var(--dusk-sky-low) 55%, var(--dusk-sky-top)))",
  "--l-rim": "light-dark(color-mix(in oklab, var(--sky-low) 70%, white), var(--dusk-sky-low))",
  // At dusk the sun has already set; the amber horizon remains.
  "--l-sun": "light-dark(var(--mark), transparent)",
  ...Object.fromEntries(
    [1, 2, 3, 4, 5, 6].map((n) => [
      `--l-ridge-${n}`,
      `light-dark(var(--ridge-${n}), var(--dusk-ridge-${n}))`,
    ]),
  ),
} as CSSProperties;

export function Landscape({ scene = "panel", className }: { scene?: SceneName; className?: string }) {
  const id = useId().replace(/:/g, "");
  const { height, sun, ridges, hazes } = built[scene];
  return (
    <svg
      viewBox={`0 0 ${W} ${height}`}
      preserveAspectRatio="xMidYMax slice"
      className={className}
      style={palette}
      aria-hidden
      focusable="false"
    >
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: "var(--l-sky-top)" }} />
          <stop offset="0.6" style={{ stopColor: "var(--l-sky-mid)" }} />
          <stop offset="0.9" style={{ stopColor: "var(--l-sky-low)" }} />
        </linearGradient>
        <linearGradient id={`${id}-haze`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: "var(--l-haze)", stopOpacity: 0 }} />
          <stop offset="0.75" style={{ stopColor: "var(--l-haze)", stopOpacity: 0.45 }} />
          <stop offset="1" style={{ stopColor: "var(--l-haze)", stopOpacity: 0.45 }} />
        </linearGradient>
        <filter id={`${id}-grain`} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.9"
            numOctaves={2}
            seed={4}
            stitchTiles="stitch"
            result="noise"
          />
          <feColorMatrix
            in="noise"
            type="matrix"
            values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.6 1.05"
            result="speckle"
          />
          <feComposite in="speckle" in2="SourceAlpha" operator="in" result="grain" />
          <feComponentTransfer in="grain" result="grainSoft">
            <feFuncA type="linear" slope={0.09} />
          </feComponentTransfer>
          <feMerge>
            <feMergeNode in="SourceGraphic" />
            <feMergeNode in="grainSoft" />
          </feMerge>
        </filter>
      </defs>
      <g filter={`url(#${id}-grain)`}>
        {/* The band sits on the panel itself: no sky box, only the ridges. */}
        {scene === "band" ? null : <rect width={W} height={height} fill={`url(#${id}-sky)`} />}
        {sun ? <circle cx={sun.cx} cy={sun.cy} r={sun.r} style={{ fill: "var(--l-sun)" }} /> : null}
        {ridges.map((r, i) => {
          const haze = hazes[i];
          return (
            <g key={r.n}>
              <clipPath id={`${id}-clip-${r.n}`}>
                <path d={r.d} />
              </clipPath>
              <path d={r.d} style={{ fill: `var(--l-ridge-${r.n})` }} />
              {i < 3 ? (
                <path
                  d={r.crest}
                  fill="none"
                  strokeWidth={1.4}
                  vectorEffect="non-scaling-stroke"
                  style={{ stroke: "var(--l-rim)", strokeOpacity: 0.36 - i * 0.1 }}
                />
              ) : null}
              {haze ? (
                <rect
                  x="0"
                  y={haze.y}
                  width={W}
                  height={haze.h}
                  fill={`url(#${id}-haze)`}
                  clipPath={`url(#${id}-clip-${r.n})`}
                />
              ) : null}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
