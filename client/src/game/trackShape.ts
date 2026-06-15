import { wrapAngle } from "./utils";

/**
 * Pure centerline-shaping helpers used while a Track is built (see track.ts).
 * They take and mutate plain {x,z,wn,wp} point arrays — no THREE, no Track — so
 * they stay easy to reason about and unit-test in isolation. SPACING/RUNOFF are
 * passed in rather than imported to keep this module free of track.ts (which
 * imports these), avoiding an import cycle.
 */

/** turn-per-window (rad) at which a corner is considered chicane-tight */
const CORNER_TURN = 0.18;
/** chicane bulge must clear (half-width + runoff) * this to block a straight cut */
const CHICANE_CUT_MARGIN = 1.05;
/** only deepen corners tighter than this curvature (rad/m, ≈ slower than 115 km/h) */
const CHICANE_MIN_CURV = 0.027;
/** cap on chicane throw amplification */
const CHICANE_MAX_FACTOR = 2.5;
/** S-sequences longer than this (m) are sweepers, not chicanes — left alone */
const CHICANE_MAX_LEN = 170;

type Pt = { x: number; z: number; wn: number; wp: number };

/**
 * Pull the sharpest corners toward a wide moving-average line. The blend
 * weight ramps up with the local turn rate, so straights (near-zero turn) stay
 * put and only chicanes/hairpins ease open. Shape and lap length are preserved
 * to within a few meters; tight chicanes go from ~11m to ~18-21m radius.
 */
export function relaxTightCorners(
  pts: Pt[],
  radius: number,
  strength: number,
  passes: number,
): void {
  if (strength <= 0) return;
  const m = pts.length;
  for (let pass = 0; pass < passes; pass++) {
    // local turn magnitude per point (heading change over a ~4-sample window)
    const turn = new Array<number>(m);
    for (let i = 0; i < m; i++) {
      const a = pts[(i - 2 + m) % m];
      const b = pts[i];
      const c = pts[(i + 2) % m];
      const h1 = Math.atan2(b.x - a.x, b.z - a.z);
      const h2 = Math.atan2(c.x - b.x, c.z - b.z);
      turn[i] = Math.abs(wrapAngle(h2 - h1));
    }
    // weight saturates where the turn is chicane-tight; smooth it twice so the
    // blend ramps in and out gradually (no kink at the corner's edges)
    let w = turn.map((t) => Math.min(1, t / CORNER_TURN));
    for (let s = 0; s < 2; s++) {
      const nw = new Array<number>(m);
      for (let i = 0; i < m; i++) {
        let sum = 0;
        for (let k = -6; k <= 6; k++) sum += w[(i + k + m) % m];
        nw[i] = sum / 13;
      }
      w = nw;
    }
    // wide moving average of positions, then blend each point toward it
    const avg = new Array<{ x: number; z: number }>(m);
    for (let i = 0; i < m; i++) {
      let sx = 0;
      let sz = 0;
      for (let k = -radius; k <= radius; k++) {
        const p = pts[(i + k + m) % m];
        sx += p.x;
        sz += p.z;
      }
      avg[i] = { x: sx / (radius * 2 + 1), z: sz / (radius * 2 + 1) };
    }
    for (let i = 0; i < m; i++) {
      const f = w[i] * strength;
      pts[i].x = pts[i].x * (1 - f) + avg[i].x * f;
      pts[i].z = pts[i].z * (1 - f) + avg[i].z * f;
    }
  }
}

/** per-point signed curvature (rad/m) from the tangent heading change */
function curvatures(
  pts: { x: number; z: number }[],
  spacing: number,
): { curv: number[]; sign: number[] } {
  const m = pts.length;
  const tx = new Array<number>(m);
  const tz = new Array<number>(m);
  for (let i = 0; i < m; i++) {
    const a = pts[(i - 1 + m) % m];
    const b = pts[(i + 1) % m];
    const x = b.x - a.x;
    const z = b.z - a.z;
    const l = Math.hypot(x, z) || 1;
    tx[i] = x / l;
    tz[i] = z / l;
  }
  const curv = new Array<number>(m);
  const sign = new Array<number>(m);
  for (let i = 0; i < m; i++) {
    const a = (i - 2 + m) % m;
    const b = (i + 2) % m;
    const dh = wrapAngle(Math.atan2(tx[b], tz[b]) - Math.atan2(tx[a], tz[a]));
    curv[i] = dh / (spacing * 4);
    // deadband so gentle drift isn't treated as a corner
    sign[i] = Math.abs(dh) < 0.012 ? 0 : Math.sign(dh);
  }
  return { curv, sign };
}

/**
 * Deepen shallow slow chicanes so they can't be straight-lined. A chicane is a
 * pair of opposite kinks; if its sideways bulge is smaller than the drivable
 * corridor (road + paved runoff), a straight line fits through it and you skip
 * the corner. For each tight enough S-sequence whose bulge falls short, scale
 * the apex offset (about the entry→exit chord, tapered to the ends) until it
 * pushes past half-width + runoff. Fast flicks and already-deep corners are
 * left untouched, so only genuinely cheesable corners change.
 */
export function deepenChicanes(pts: Pt[], spacing: number, runoff: number): void {
  const m = pts.length;
  const { curv, sign } = curvatures(pts, spacing);

  // collect S-runs: a flip of curvature sign within a bounded arc length
  let i = 0;
  while (i < m) {
    if (sign[i] === 0) {
      i++;
      continue;
    }
    let j = i;
    let flips = 0;
    let last = sign[i];
    let len = 0;
    while (j < m - 1) {
      let gap = 0;
      let k = j + 1;
      while (k < m && sign[k] === 0 && gap < 10) {
        gap++;
        k++;
      }
      if (k >= m || sign[k] === 0) break;
      len += Math.hypot(pts[k].x - pts[j].x, pts[k].z - pts[j].z);
      if (len > CHICANE_MAX_LEN) break;
      if (sign[k] !== last) {
        flips++;
        last = sign[k];
      }
      j = k;
    }

    if (flips >= 1) {
      const a = i;
      const b = j;
      // entry→exit chord and its normal
      const A = pts[a];
      const B = pts[b];
      let ux = B.x - A.x;
      let uz = B.z - A.z;
      const ul = Math.hypot(ux, uz) || 1;
      ux /= ul;
      uz /= ul;
      const nx = -uz;
      const nz = ux;
      // bulge off the chord, mean half-width, and tightest curvature in the run
      let maxBulge = 0;
      let halfSum = 0;
      let maxCurv = 0;
      const perp: number[] = [];
      for (let q = a; q <= b; q++) {
        const pp = (pts[q].x - A.x) * nx + (pts[q].z - A.z) * nz;
        perp.push(pp);
        if (Math.abs(pp) > maxBulge) maxBulge = Math.abs(pp);
        halfSum += Math.min(pts[q].wn, pts[q].wp);
        if (Math.abs(curv[q]) > maxCurv) maxCurv = Math.abs(curv[q]);
      }
      const halfW = halfSum / (b - a + 1);
      const need = (halfW + runoff) * CHICANE_CUT_MARGIN;
      // only a genuine slow corner that is actually cheesable
      if (maxCurv >= CHICANE_MIN_CURV && maxBulge >= 0.5 && maxBulge < need) {
        const factor = Math.min(need / maxBulge, CHICANE_MAX_FACTOR);
        for (let q = a; q <= b; q++) {
          const t = (q - a) / (b - a);
          const win = Math.sin(Math.PI * t); // 0 at the anchors, 1 mid-corner
          const extra = (factor - 1) * perp[q - a] * win;
          pts[q].x += nx * extra;
          pts[q].z += nz * extra;
        }
      }
    }
    i = j + 1;
  }
}

/** small deterministic PRNG (mulberry32) — fixes elevation per track seed */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function catmullRom(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  t: number,
): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}
