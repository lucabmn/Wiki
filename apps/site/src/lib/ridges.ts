/**
 * Build-time ridgeline generator for the landscape scenes.
 * Deterministic (seeded), so the scene is identical on every build and costs nothing at runtime.
 */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 1D value noise with smoothstep interpolation, range roughly -1..1. */
function valueNoise(rand: () => number, cells: number) {
  const values = Array.from({ length: cells + 2 }, () => rand() * 2 - 1);
  return (t: number) => {
    const x = t * cells;
    const i = Math.floor(x);
    const f = x - i;
    const s = f * f * (3 - 2 * f);
    return values[i]! * (1 - s) + values[i + 1]! * s;
  };
}

export interface RidgeSpec {
  seed: number;
  /** Average crest height (y in viewBox units, larger = lower). */
  base: number;
  /** Peak-to-valley amplitude in viewBox units. */
  amplitude: number;
  /** Number of large landforms across the width. */
  forms: number;
  /** 0 = rolling hills, 1 = sharper mountain crests. */
  sharpness: number;
  /** Fine detail on top of the large forms (fraction of amplitude). */
  detail?: number;
  /** Optional slope across the width: positive rises toward the right. */
  tilt?: number;
  /** Optional bump: [center 0..1, width 0..1, height in units]. Shapes a deliberate hill. */
  bumps?: Array<[number, number, number]>;
}

export interface Ridge {
  d: string;
  /** The crest line alone (open path), for the sunlit rim. */
  crest: string;
  /** Highest crest point (smallest y). */
  top: number;
  /** Lowest crest point (largest y). */
  bottom: number;
  /** Crest height at x (linear between samples). */
  yAt: (x: number) => number;
}

/** Catmull-Rom through the points, emitted as cubic Béziers. */
function smoothPath(points: Array<[number, number]>) {
  let d = `M${points[0]![0].toFixed(1)} ${points[0]![1].toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[i + 2] ?? p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += `C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

export function ridge(spec: RidgeSpec, width: number, height: number): Ridge {
  const rand = mulberry32(spec.seed);
  const large = valueNoise(rand, spec.forms);
  const mid = valueNoise(rand, spec.forms * 3);
  const fine = valueNoise(rand, spec.forms * 9);
  const detail = spec.detail ?? 0.12;
  const steps = Math.round(width / 14);
  const points: Array<[number, number]> = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    let h = large(t) * 0.68 + mid(t) * 0.3;
    // Sharpen crests: fold the signal so peaks become ridges, keep valleys soft.
    if (spec.sharpness > 0) {
      const folded = 1 - Math.abs(h) * 2;
      h = h * (1 - spec.sharpness) + folded * 0.5 * spec.sharpness;
    }
    h += fine(t) * detail;
    let y = spec.base - h * spec.amplitude;
    if (spec.tilt) y -= (t - 0.5) * spec.tilt;
    for (const [c, w, a] of spec.bumps ?? []) {
      const k = (t - c) / w;
      y -= a * Math.exp(-k * k * 2.2);
    }
    points.push([t * width, y]);
  }

  const ys = points.map((p) => p[1]);
  const crest = smoothPath(points);
  const d = `${crest}L${width} ${height}L0 ${height}Z`;
  const yAt = (x: number) => {
    const f = Math.min(Math.max(x / width, 0), 1) * steps;
    const i = Math.min(Math.floor(f), steps - 1);
    return points[i]![1] + (points[i + 1]![1] - points[i]![1]) * (f - i);
  };
  return { d, crest, top: Math.min(...ys), bottom: Math.max(...ys), yAt };
}
