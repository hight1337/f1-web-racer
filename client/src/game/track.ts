import type { TrackData } from "@f1web/shared";
import { wrapAngle } from "./utils";

/** distance between road edge and the wall, meters */
export const RUNOFF = 5;
/** kerb width outside the road edge, still decent grip */
export const KERB_W = 1.4;
/**
 * Of the RUNOFF margin, the inner strip is paved asphalt runoff — drivable but
 * dusty (the old behaviour). The remainder, out to the wall, is a non-drivable
 * gravel/grass VERGE that scrubs speed hard. Layering them turns a flat grey
 * apron into a track that reads like a real circuit and punishes running wide.
 */
export const ASPHALT_RUNOFF = 2.5;
/** what the car is sitting on — drives grip physics AND which apron renders */
export type Surface = "tarmac" | "kerb" | "runoff" | "gravel" | "grass";
/** corner sharpness (rad/m) that earns a painted kerb */
const KERB_CURV = 0.011;
/** corner sharpness (rad/m) whose OUTSIDE verge becomes a gravel trap */
const GRAVEL_CURV = 0.0065;
/** resampled centerline spacing, meters */
const SPACING = 3;
const N_GATES = 10;
/**
 * Cars render at 1.45x real size (see carMesh CAR_VISUAL_SCALE), so widths
 * scale by the same factor — the track-to-car proportion then matches the
 * real world: ~3 cars abreast on normal sections, tight where the real
 * circuit is tight. Everything (mesh, physics, walls, grid) derives from
 * the scaled samples.
 */
const WIDTH_SCALE = 1.45;
/**
 * Real laps (5-7 km) take too long for casual racing — compress the
 * centerline to 70%. Corners tighten proportionally; widths stay at the
 * scaled real values above, so the track also feels a touch wider.
 */
const LENGTH_SCALE = 0.7;
/**
 * Chicane relief. The source data is sparse, so splining through a tight S
 * concentrates the whole direction change into a few samples — a radius far
 * tighter than the real corner. That makes chicanes brutal to drive AND
 * collapses the inside runoff/wall onto the road (the offset curve folds once
 * its width exceeds the local radius). relaxTightCorners() opens only the
 * sharpest corners toward a flowing arc; straights are untouched.
 */
/** turn-per-window (rad) at which a corner is considered chicane-tight */
const CORNER_TURN = 0.18;
/** how far tight corners are pulled toward a flowing line, 0..1 (0 = off) */
const CORNER_SMOOTH = 0.35;
/** moving-average half-window for the relaxed line, in samples (~30m) */
const CORNER_WINDOW = 10;
const CORNER_PASSES = 3;
/**
 * Track shaping toward better play (grounded in racing-track design practice):
 *  - widen the narrowest sections to ~4.8 car widths so no part feels cramped;
 *  - make slow chicanes "uncuttable": a chicane is two corners with a straight
 *    line through both, and since the paved runoff is drivable you can cheese a
 *    shallow one by going straight over it. deepenChicanes() pushes the apex
 *    bulge past (half-width + runoff) so the straight-line shortcut hits the
 *    wall. Only genuine slow corners are deepened — fast flicks are left alone.
 */
/** minimum road half-width, meters (~4.8 car widths full) */
const MIN_HALF_WIDTH = 6.0;
/** chicane bulge must clear (half-width + runoff) * this to block a straight cut */
const CHICANE_CUT_MARGIN = 1.05;
/** only deepen corners tighter than this curvature (rad/m, ≈ slower than 115 km/h) */
const CHICANE_MIN_CURV = 0.027;
/** cap on chicane throw amplification */
const CHICANE_MAX_FACTOR = 2.5;
/** S-sequences longer than this (m) are sweepers, not chicanes — left alone */
const CHICANE_MAX_LEN = 170;

export interface TrackSample {
  x: number;
  z: number;
  /** unit tangent (direction of travel) */
  tx: number;
  tz: number;
  /** unit normal = tangent rotated +90deg in data space */
  nx: number;
  nz: number;
  /** road half-widths along +n / -n */
  wn: number;
  wp: number;
  /** cumulative centerline distance from start line */
  dist: number;
  /** curvature, rad/m, signed */
  curv: number;
}

export interface NearestResult {
  idx: number;
  /** signed offset along the sample normal */
  lateral: number;
  /** distance along the centerline, meters */
  progress: number;
}

export interface GridSlot {
  x: number;
  z: number;
  heading: number;
  idx: number;
}

/**
 * Runtime track: smooth resampled centerline with tangents/normals,
 * nearest-point queries, checkpoint gates and grid slots.
 */
export class Track {
  readonly samples: TrackSample[] = [];
  readonly length: number;
  readonly gates: number[] = [];
  readonly data: TrackData;
  /**
   * Samples where a DISTANT part of the lap passes through the same spot
   * (figure-8 crossovers like Suzuka). Walls/kerbs are suppressed here so
   * the crossing renders as an open intersection instead of a barrier
   * cutting across the road.
   */
  readonly overlap: boolean[];
  /**
   * Samples that get a painted kerb (sharp enough corner, not at a crossover).
   * Shared by the physics (kerb grip) and the mesh (kerb stripes) so the rumble
   * you feel is exactly the rumble you see.
   */
  readonly kerbZone: boolean[];

  constructor(data: TrackData) {
    this.data = data;
    const raw = data.points;
    const n = raw.length;

    // Catmull-Rom resample of the closed centerline. Data columns are
    // [x, y, wRight, wLeft]; data y maps to world z. With y->z the data's
    // "right of travel" side lies along +normal (n = tangent rotated +90 in
    // data space), so wn (width along +n) = wRight and wp = wLeft.
    const pts: { x: number; z: number; wn: number; wp: number }[] = [];
    for (let i = 0; i < n; i++) {
      const p0 = raw[(i - 1 + n) % n];
      const p1 = raw[i];
      const p2 = raw[(i + 1) % n];
      const p3 = raw[(i + 2) % n];
      const segLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const steps = Math.max(1, Math.round(segLen / SPACING));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        pts.push({
          x: catmullRom(p0[0], p1[0], p2[0], p3[0], t) * LENGTH_SCALE,
          z: catmullRom(p0[1], p1[1], p2[1], p3[1], t) * LENGTH_SCALE,
          wn: (p1[2] + (p2[2] - p1[2]) * t) * WIDTH_SCALE,
          wp: (p1[3] + (p2[3] - p1[3]) * t) * WIDTH_SCALE,
        });
      }
    }

    // shape the line for play before deriving tangents/curvature, so both the
    // physics and the mesh see it: widen the narrowest sections, relax the
    // tightest kinks, then deepen any shallow slow chicane so it can't be cut
    for (const p of pts) {
      p.wn = Math.max(p.wn, MIN_HALF_WIDTH);
      p.wp = Math.max(p.wp, MIN_HALF_WIDTH);
    }
    relaxTightCorners(pts, CORNER_WINDOW, CORNER_SMOOTH, CORNER_PASSES);
    deepenChicanes(pts);

    const m = pts.length;
    let dist = 0;
    for (let i = 0; i < m; i++) {
      const prev = pts[(i - 1 + m) % m];
      const cur = pts[i];
      const next = pts[(i + 1) % m];
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      if (i > 0) dist += Math.hypot(cur.x - prev.x, cur.z - prev.z);
      this.samples.push({
        x: cur.x,
        z: cur.z,
        tx,
        tz,
        nx: -tz,
        nz: tx,
        wn: cur.wn,
        wp: cur.wp,
        dist,
        curv: 0,
      });
    }
    this.length =
      dist + Math.hypot(pts[0].x - pts[m - 1].x, pts[0].z - pts[m - 1].z);

    // curvature = heading change per meter, smoothed over a small window
    for (let i = 0; i < m; i++) {
      const a = this.samples[(i - 2 + m) % m];
      const b = this.samples[(i + 2) % m];
      const dh = wrapAngle(Math.atan2(b.tx, b.tz) - Math.atan2(a.tx, a.tz));
      this.samples[i].curv = dh / (SPACING * 4);
    }

    for (let g = 0; g < N_GATES; g++) {
      this.gates.push(Math.floor((g * m) / N_GATES));
    }

    // overlap detection: distant-in-lap sample pairs that nearly coincide
    this.overlap = new Array(m).fill(false);
    for (let i = 0; i < m; i += 2) {
      const si = this.samples[i];
      for (let j = i + 120; j < m; j += 2) {
        const wrapSep = Math.min(j - i, m - (j - i));
        if (wrapSep < 120) continue;
        const dx = si.x - this.samples[j].x;
        const dz = si.z - this.samples[j].z;
        if (dx * dx + dz * dz < 20 * 20) {
          for (let k = -10; k <= 10; k++) {
            this.overlap[(i + k + m) % m] = true;
            this.overlap[(j + k + m) % m] = true;
          }
        }
      }
    }

    // kerb zones: sharp-enough corners, padded a few samples; none where a
    // distant lap section crosses through (the apron is suppressed there)
    this.kerbZone = new Array(m).fill(false);
    for (let i = 0; i < m; i++) {
      if (Math.abs(this.samples[i].curv) > KERB_CURV) {
        for (let k = -4; k <= 4; k++) this.kerbZone[(i + k + m) % m] = true;
      }
    }
    for (let i = 0; i < m; i++) {
      if (this.overlap[i]) this.kerbZone[i] = false;
    }
  }

  /**
   * Which surface sits under a point given its nearest sample and signed
   * lateral offset. Bands outward from the road edge: kerb (sharp corners
   * only) → paved asphalt runoff → gravel/grass verge → (wall beyond RUNOFF).
   */
  surfaceAt(idx: number, lateral: number): Surface {
    const s = this.samples[idx];
    const side = lateral >= 0 ? 1 : -1;
    const roadW = side === 1 ? s.wn : s.wp;
    const a = Math.abs(lateral);
    if (a <= roadW) return "tarmac";
    if (a <= roadW + KERB_W && this.kerbZone[idx]) return "kerb";
    if (a <= roadW + ASPHALT_RUNOFF) return "runoff";
    return this.vergeKind(idx, side);
  }

  /**
   * The verge (gravel/grass apron) type for a sample on a given side. Gravel
   * traps line the OUTSIDE of real corners; everything else is grassed.
   * `side` is +1 along +normal (the wn edge), -1 along -normal (the wp edge).
   */
  vergeKind(idx: number, side: number): "gravel" | "grass" {
    const c = this.samples[idx].curv;
    return Math.abs(c) > GRAVEL_CURV && side === Math.sign(c)
      ? "gravel"
      : "grass";
  }

  /**
   * Distance from a point to the nearest barrier, checked against EVERY
   * part of the lap (brute force; for one-time scenery placement). Positive
   * = outside all walls by that many meters.
   */
  minClearance(x: number, z: number): number {
    let best = Infinity;
    for (let i = 0; i < this.samples.length; i += 2) {
      const s = this.samples[i];
      const dx = x - s.x;
      const dz = z - s.z;
      const lat = Math.abs(dx * s.nx + dz * s.nz);
      const along = Math.abs(dx * s.tx + dz * s.tz);
      if (along > 8) continue; // not abreast of this sample
      const wall = Math.max(s.wn, s.wp) + RUNOFF;
      best = Math.min(best, lat - wall);
    }
    return best;
  }

  headingAt(idx: number): number {
    const s = this.samples[idx];
    return Math.atan2(s.tx, s.tz);
  }

  /**
   * Nearest sample to a position. `hint` is the previous result's index;
   * searches a local window first and falls back to a full scan if the
   * window result looks wrong (teleport/reset).
   */
  nearest(x: number, z: number, hint = 0): NearestResult {
    const m = this.samples.length;
    let best = this.scan(x, z, hint - 40, hint + 40);
    const bs = this.samples[best];
    if ((x - bs.x) ** 2 + (z - bs.z) ** 2 > 60 * 60) {
      best = this.scan(x, z, 0, m - 1);
    }
    const s = this.samples[best];
    const dx = x - s.x;
    const dz = z - s.z;
    const along = dx * s.tx + dz * s.tz;
    return {
      idx: best,
      lateral: dx * s.nx + dz * s.nz,
      progress: (s.dist + along + this.length) % this.length,
    };
  }

  private scan(x: number, z: number, from: number, to: number): number {
    const m = this.samples.length;
    let bestD = Infinity;
    let best = 0;
    for (let i = from; i <= to; i++) {
      const s = this.samples[((i % m) + m) % m];
      const d = (x - s.x) ** 2 + (z - s.z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = ((i % m) + m) % m;
      }
    }
    return best;
  }

  /** standing-start grid: two staggered columns behind the start line */
  gridSlot(slot: number): GridSlot {
    const m = this.samples.length;
    const back = 12 + slot * 8; // meters behind the line
    const idx = (m - Math.round(back / SPACING) + m) % m;
    const s = this.samples[idx];
    const side = (slot % 2 === 0 ? 1 : -1) * 2.2;
    return {
      x: s.x + s.nx * side,
      z: s.z + s.nz * side,
      heading: Math.atan2(s.tx, s.tz),
      idx,
    };
  }

  /** respawn pose at the nearest centerline point */
  resetPose(x: number, z: number, hint: number): GridSlot {
    const near = this.nearest(x, z, hint);
    const s = this.samples[near.idx];
    return { x: s.x, z: s.z, heading: this.headingAt(near.idx), idx: near.idx };
  }
}

/**
 * Pull the sharpest corners toward a wide moving-average line. The blend
 * weight ramps up with the local turn rate, so straights (near-zero turn) stay
 * put and only chicanes/hairpins ease open. Shape and lap length are preserved
 * to within a few meters; tight chicanes go from ~11m to ~18-21m radius.
 */
function relaxTightCorners(
  pts: { x: number; z: number; wn: number; wp: number }[],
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
): { curv: number[]; sign: number[] } {
  const m = pts.length;
  const tx = new Array<number>(m);
  const tz = new Array<number>(m);
  for (let i = 0; i < m; i++) {
    const a = pts[(i - 1 + m) % m];
    const b = pts[(i + 1) % m];
    let x = b.x - a.x;
    let z = b.z - a.z;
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
    curv[i] = dh / (SPACING * 4);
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
function deepenChicanes(
  pts: { x: number; z: number; wn: number; wp: number }[],
): void {
  const m = pts.length;
  const { curv, sign } = curvatures(pts);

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
      const need = (halfW + RUNOFF) * CHICANE_CUT_MARGIN;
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

function catmullRom(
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
