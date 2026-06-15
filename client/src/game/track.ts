import type { TrackData } from "@f1web/shared";
import {
  catmullRom,
  deepenChicanes,
  mulberry32,
  relaxTightCorners,
} from "./trackShape";
import { wrapAngle } from "./utils";

/** drivable asphalt surface height above the centerline datum, meters — the
 *  cars sit on this, and the road mesh renders at it (see trackMesh) */
export const ROAD_Y = 0.02;
/** bridge deck thickness, meters — shared by the mesh and the camera ceiling */
export const BRIDGE_DECK = 0.9;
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
/** F1-style timing sectors the lap is split into for per-section split times */
const N_SECTORS = 3;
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
  /** road surface height (world Y), meters — see buildElevation */
  y: number;
  /** longitudinal slope dy/ds along +progress (rise over run) */
  slope: number;
}

export interface NearestResult {
  idx: number;
  /** signed offset along the sample normal */
  lateral: number;
  /** distance along the centerline, meters */
  progress: number;
  /** signed offset along the sample tangent from the sample point, meters */
  along: number;
}

/**
 * Per-track elevation signatures. The source centerlines (TUMFTM) are pure 2D,
 * so height is synthesised: a smooth, seamless profile is summed from a few
 * low harmonics of the lap parameter (integer frequencies → it wraps exactly
 * at the start/finish), then scaled to a peak-to-peak `amp` and clamped to a
 * `maxGrade` so no slope is undrivable. `seed` fixes the harmonic phases, so a
 * track's hills are deterministic and tuned to its real character: Monza is
 * famously flat, Spa plunges and climbs hard, Interlagos and Suzuka undulate.
 */
interface ElevationSig {
  seed: number;
  /** peak-to-peak height variation over the lap, meters */
  amp: number;
  /** cap on |dy/ds| — the steepest gradient allowed, rise over run */
  maxGrade: number;
}
const ELEVATION: Record<string, ElevationSig> = {
  monza: { seed: 11, amp: 4, maxGrade: 0.025 },
  spa: { seed: 23, amp: 20, maxGrade: 0.105 },
  silverstone: { seed: 37, amp: 7, maxGrade: 0.04 },
  suzuka: { seed: 51, amp: 13, maxGrade: 0.07 },
  interlagos: { seed: 67, amp: 16, maxGrade: 0.085 },
};
const ELEVATION_DEFAULT: ElevationSig = { seed: 7, amp: 10, maxGrade: 0.06 };
/** how many harmonics shape the profile — low count keeps hills long, rolling */
const ELEV_HARMONICS = 6;
/**
 * Width of the graded grass apron outside the wall, meters. The surrounding
 * terrain is built per-sample (see scene.buildApron / Track.groundHeightAt):
 * it starts flush with the road height at the wall and ramps down to a base
 * floor over this distance, so the road is never buried and its edge never
 * cliffs — a global heightfield grid can't hug a ribbon this thin.
 */
export const APRON_W = 130;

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
  /**
   * Sample index where each timing sector starts. sectorStart[0] is the
   * start/finish line; sector s runs from sectorStart[s] to sectorStart[s+1]
   * (the last sector wraps back to the line). Independent of the anti-cut
   * gates — these only drive the per-section split times.
   */
  readonly sectorStart: number[] = [];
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
  /**
   * Samples forming the UPPER deck of a vertically-separated self-crossing (a
   * bridge/overpass). Unlike `overlap` these KEEP their borders — the road
   * passing underneath is metres below, so nothing actually conflicts — and
   * they get deck-thickness + support-pier geometry (see trackMesh.buildBridges).
   */
  readonly bridge: boolean[];
  /** for a bridge sample, the road height of the section passing underneath */
  readonly bridgeBelowY: number[];
  /**
   * Indices where `bridge` is true. ceilingAt() runs every frame; iterating
   * this list instead of scanning all samples makes it free on the common
   * bridge-less track (the list is empty) and cheap on the rare one.
   */
  readonly bridgeIdx: number[] = [];
  /** lowest road point on the lap — the base level the terrain floor sits at */
  minY = 0;
  /** the flat base ground level the open terrain settles to (minY - 1) */
  floorY = 0;
  /**
   * Per-sample grass-apron width and graded outer-edge height, one entry per
   * side: index 0 = +normal side, 1 = -normal side. This is the SINGLE source
   * of truth for the terrain skirt around the road — the apron mesh
   * (scene.buildApron) renders from it and groundHeightAt() reads from it, so
   * the visible ground and the surface scenery is placed on are guaranteed to
   * be the same. See buildTerrain() for how the width/height are derived.
   */
  readonly apronW: [number[], number[]] = [[], []];
  readonly apronTargetY: [number[], number[]] = [[], []];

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
    deepenChicanes(pts, SPACING, RUNOFF);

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
        y: 0,
        slope: 0,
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

    this.buildElevation();
    this.floorY = this.minY - 1;
    this.buildTerrain();

    for (let g = 0; g < N_GATES; g++) {
      this.gates.push(Math.floor((g * m) / N_GATES));
    }
    for (let s = 0; s < N_SECTORS; s++) {
      this.sectorStart.push(Math.floor((s * m) / N_SECTORS));
    }

    // Self-crossing detection: distant-in-lap sample pairs that nearly coincide
    // in plan view. Now that the track has elevation we split these two ways by
    // their height gap. Coplanar pairs (a genuine flat merge) still suppress
    // borders so a wall never cuts across the coincident road. A pair with a
    // real height gap is an OVERPASS: one road bridges over the other, nothing
    // collides, so both keep full borders and the upper run becomes a bridge.
    this.overlap = new Array(m).fill(false);
    this.bridge = new Array(m).fill(false);
    this.bridgeBelowY = new Array(m).fill(0);
    const COPLANAR_GAP = 2.5; // metres; below this the two roads truly conflict
    for (let i = 0; i < m; i += 2) {
      const si = this.samples[i];
      for (let j = i + 120; j < m; j += 2) {
        const wrapSep = Math.min(j - i, m - (j - i));
        if (wrapSep < 120) continue;
        const dx = si.x - this.samples[j].x;
        const dz = si.z - this.samples[j].z;
        if (dx * dx + dz * dz < 20 * 20) {
          if (Math.abs(si.y - this.samples[j].y) < COPLANAR_GAP) {
            for (let k = -10; k <= 10; k++) {
              this.overlap[(i + k + m) % m] = true;
              this.overlap[(j + k + m) % m] = true;
            }
          } else {
            const up = si.y > this.samples[j].y ? i : j;
            const belowY = this.samples[si.y > this.samples[j].y ? j : i].y;
            for (let k = -10; k <= 10; k++) {
              const u = (up + k + m) % m;
              this.bridge[u] = true;
              this.bridgeBelowY[u] = belowY;
            }
          }
        }
      }
    }

    for (let i = 0; i < m; i++) if (this.bridge[i]) this.bridgeIdx.push(i);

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
   * Synthesise a smooth, seamless elevation profile and write it into every
   * sample's `y` and `slope`. Built from a handful of low harmonics of the lap
   * parameter u = dist/length: integer frequencies are exactly periodic over
   * the loop, so height and slope match at the start/finish seam with no kink.
   * The raw profile is zero-meaned (the lap stays centered on y=0), scaled to
   * the track's peak-to-peak `amp`, then uniformly shrunk if any gradient would
   * exceed `maxGrade` (uniform scaling preserves the seamless wrap).
   */
  private buildElevation(): void {
    const m = this.samples.length;
    const sig = ELEVATION[this.data.id] ?? ELEVATION_DEFAULT;
    const rng = mulberry32(sig.seed);

    // per-harmonic weight (1/k → low frequencies dominate, long rolling hills)
    // and phase, both fixed by the seed
    const weight: number[] = [];
    const phase: number[] = [];
    for (let k = 1; k <= ELEV_HARMONICS; k++) {
      weight.push((0.4 + rng() * 0.6) / k);
      phase.push(rng() * Math.PI * 2);
    }

    const raw = new Array<number>(m);
    let mean = 0;
    for (let i = 0; i < m; i++) {
      const u = this.samples[i].dist / this.length;
      let h = 0;
      for (let k = 1; k <= ELEV_HARMONICS; k++) {
        h += weight[k - 1] * Math.sin(2 * Math.PI * k * u + phase[k - 1]);
      }
      raw[i] = h;
      mean += h;
    }
    mean /= m;

    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < m; i++) {
      raw[i] -= mean;
      if (raw[i] < lo) lo = raw[i];
      if (raw[i] > hi) hi = raw[i];
    }

    let scale = sig.amp / (hi - lo || 1);
    // clamp the steepest gradient: ds between neighbours is ~2*SPACING
    let maxGrade = 0;
    for (let i = 0; i < m; i++) {
      const g =
        (Math.abs(raw[(i + 1) % m] - raw[(i - 1 + m) % m]) * scale) /
        (2 * SPACING);
      if (g > maxGrade) maxGrade = g;
    }
    if (maxGrade > sig.maxGrade) scale *= sig.maxGrade / maxGrade;

    let minY = Infinity;
    for (let i = 0; i < m; i++) {
      this.samples[i].y = raw[i] * scale;
      if (this.samples[i].y < minY) minY = this.samples[i].y;
    }
    this.minY = minY;
    for (let i = 0; i < m; i++) {
      this.samples[i].slope =
        (this.samples[(i + 1) % m].y - this.samples[(i - 1 + m) % m].y) /
        (2 * SPACING);
    }
  }

  /**
   * Derive the per-sample grass-apron width and graded outer-edge height for
   * both sides (apronW / apronTargetY) — the surrounding terrain that bridges
   * the road edge down to the open ground.
   *
   * Each side reaches HALF the distance to the nearest other part of the lap
   * (the Voronoi midline), so a section's apron meets the facing apron of a
   * close neighbour exactly there instead of leaving a gap. The outer edge
   * grades from the road height toward a target that is the LOWER of this road
   * and that nearest neighbour: never above either road, so terrain can't bulge
   * over a road or its wall; and because min(a,b) is symmetric, the neighbour's
   * facing apron grades to the IDENTICAL height, so the two meet flush with no
   * seam or hole. Where nothing is near (the open infield/outfield) the apron
   * is full width and settles all the way to the flat base floor.
   */
  private buildTerrain(): void {
    const s = this.samples;
    const m = s.length;
    const floor = this.floorY;
    // indices this close in lap order are the same continuous stretch of road,
    // not a separate section to clip the apron against
    const LAP_WIN = 50;
    for (let si = 0; si < 2; si++) {
      const side = si === 0 ? 1 : -1;
      const rawW = new Array<number>(m);
      const rawLow = new Array<number>(m);
      for (let i = 0; i < m; i++) {
        const p = s[i];
        const w = (side === 1 ? p.wn : p.wp) + RUNOFF;
        const wx = p.x + p.nx * side * w;
        const wz = p.z + p.nz * side * w;
        let best = Infinity;
        let bestY = floor;
        let bestWall = 0;
        for (let j = 0; j < m; j += 3) {
          const lap = Math.min(Math.abs(i - j), m - Math.abs(i - j));
          if (lap <= LAP_WIN) continue;
          const nb = s[j];
          const dx = wx - nb.x;
          const dz = wz - nb.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < best) {
            best = d2;
            bestY = nb.y;
            // the neighbour's facing wall half-width (the side pointing back
            // toward this apron) — needed so we measure the gap to its ROAD
            // EDGE, not its centerline
            const lateral = dx * nb.nx + dz * nb.nz;
            bestWall = (lateral >= 0 ? nb.wn : nb.wp) + RUNOFF;
          }
        }
        // stop at the midpoint of the WALL-TO-WALL gap to the neighbour: far
        // enough to meet that neighbour's facing apron (no hole), but never
        // reaching over its road — a high section's apron extending onto a
        // lower road is what buried the lower corner's inner edge under grass
        const gap = Math.sqrt(best) - bestWall;
        rawW[i] = Math.min(APRON_W, Math.max(2, gap * 0.5));
        rawLow[i] = Math.min(p.y, bestY);
      }
      // smooth width + target around the loop so neither jags where the matched
      // neighbour index flips between adjacent samples
      const R = 4;
      const wArr = this.apronW[si];
      const tArr = this.apronTargetY[si];
      for (let i = 0; i < m; i++) {
        let sw = 0;
        let slow = 0;
        for (let k = -R; k <= R; k++) {
          const wi = (i + k + m) % m;
          sw += rawW[wi];
          slow += rawLow[wi];
        }
        const apW = sw / (R * 2 + 1);
        const low = slow / (R * 2 + 1);
        // open aprons (full width) settle gently to the distant base floor;
        // clipped ones settle to the local low shared with the neighbour
        const openness = Math.min(apW / APRON_W, 1);
        wArr[i] = apW;
        // CAP at this sample's own road height: smoothing `low` can lift it
        // above a sample that sits in a local elevation dip, which would tilt
        // the apron UP above the road and poke a thin grass fin through at tight
        // hairpins. The cap guarantees the apron only ever grades down.
        tArr[i] = Math.min(s[i].y, low + (floor - low) * openness);
      }
    }
  }

  /**
   * Road height directly under a nearest-point result, interpolated along the
   * centerline between the matched sample and its neighbour (no banking, so
   * lateral offset doesn't change height). Used to sit the cars on the road.
   */
  groundUnder(near: NearestResult): number {
    const m = this.samples.length;
    const j =
      near.along >= 0 ? (near.idx + 1) % m : (near.idx - 1 + m) % m;
    const f = Math.min(Math.abs(near.along) / this.segLen(near.idx, j), 1);
    const yi = this.samples[near.idx].y;
    // road surface, so the car sits ON the asphalt (mesh renders at +ROAD_Y too)
    return yi + (this.samples[j].y - yi) * f + ROAD_Y;
  }

  /**
   * Longitudinal slope under a nearest result, interpolated the same way as
   * groundUnder. The per-sample slope is piecewise constant, which snaps the
   * car's visual pitch each time it crosses a sample; interpolating makes the
   * pitch (and gravity) vary continuously instead.
   */
  slopeUnder(near: NearestResult): number {
    const m = this.samples.length;
    const j =
      near.along >= 0 ? (near.idx + 1) % m : (near.idx - 1 + m) % m;
    const f = Math.min(Math.abs(near.along) / this.segLen(near.idx, j), 1);
    const si = this.samples[near.idx].slope;
    return si + (this.samples[j].slope - si) * f;
  }

  /**
   * Actual arc distance between two adjacent samples, from their cumulative
   * `dist` (with start/finish-seam wrap). Resampling/chicane-relaxation packs
   * samples far closer than the nominal SPACING in tight corners, so using
   * SPACING as the interpolation denominator made groundUnder/slopeUnder
   * discontinuous at each sample crossing there — the source of the twitch.
   */
  private segLen(idx: number, j: number): number {
    let seg = Math.abs(this.samples[j].dist - this.samples[idx].dist);
    if (seg > this.length * 0.5) seg = this.length - seg; // wrap at the seam
    return seg < 1e-3 ? SPACING : seg;
  }

  /**
   * Height of a bridge deck soffit directly above (x,z), or Infinity if none —
   * for the chase camera to duck under an overpass instead of clipping into the
   * deck. `belowY` is the viewer's height: only decks ABOVE it count, so a car
   * driving ON the deck doesn't trigger a duck under its own road.
   */
  ceilingAt(x: number, z: number, belowY: number): number {
    const s = this.samples;
    let ceil = Infinity;
    for (const i of this.bridgeIdx) {
      const p = s[i];
      const dx = x - p.x;
      const dz = z - p.z;
      const lateral = dx * p.nx + dz * p.nz;
      const along = dx * p.tx + dz * p.tz;
      const halfW = (lateral >= 0 ? p.wn : p.wp) + RUNOFF;
      if (Math.abs(lateral) > halfW || Math.abs(along) > SPACING) continue;
      const soffit = p.y + ROAD_Y - BRIDGE_DECK;
      if (soffit > belowY + 0.5 && soffit < ceil) ceil = soffit;
    }
    return ceil;
  }

  /** road height + slope + matched sample index for a world point (remotes) */
  groundAt(
    x: number,
    z: number,
    hint = 0,
  ): { y: number; slope: number; idx: number } {
    const near = this.nearest(x, z, hint);
    return { y: this.groundUnder(near), slope: this.slopeUnder(near), idx: near.idx };
  }

  /**
   * Terrain height anywhere in the world, reading the exact same per-sample
   * grass-apron model the apron MESH is built from (apronW / apronTargetY, see
   * buildTerrain), so trackside scenery sits flush on the ground it sees — no
   * floating, no sinking. Inside the wall the ground is the road's own height;
   * outside, it grades from the road height to that sample's graded target over
   * that sample's apron width. Derived from the single nearest sample, never a
   * blend, and the target never exceeds the road, so it can't bury the road.
   */
  groundHeightAt(x: number, z: number, hint = 0): number {
    const near = this.nearest(x, z, hint);
    const p = this.samples[near.idx];
    const si = near.lateral >= 0 ? 0 : 1;
    const wallW = (si === 0 ? p.wn : p.wp) + RUNOFF;
    const latAbs = Math.abs(near.lateral);
    if (latAbs <= wallW) return p.y;
    const t = Math.min((latAbs - wallW) / this.apronW[si][near.idx], 1);
    return p.y + (this.apronTargetY[si][near.idx] - p.y) * t;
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

  /** which timing sector (0-based) a sample index falls in */
  sectorIndexOf(idx: number): number {
    let s = 0;
    for (let k = this.sectorStart.length - 1; k >= 0; k--) {
      if (idx >= this.sectorStart[k]) {
        s = k;
        break;
      }
    }
    return s;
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
      along,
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
