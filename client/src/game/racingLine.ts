import * as THREE from "three";
import { DOWNFORCE, DOWNFORCE_MAX, GRIP_BASE } from "./physics";
import { Track } from "./track";
import { wrapAngle } from "./utils";

/** samples of colored guidance ahead of the car (~390m at 3m spacing) */
const AHEAD = 130;
/** the ribbon starts this many samples ahead of the car center (~nose) */
const NOSE_OFFSET = 2;
const LINE_W = 0.95;
const BASE_W = 0.55;
const Y_BASE = 0.035;
const Y_AHEAD = 0.045;
/** dash pattern: samples on / samples off */
const DASH_ON = 4;
const DASH_PERIOD = 6;

/**
 * Corridor margins for the line CENTER, in meters from the painted edge. The
 * inside (apex) margin is tighter than the outside so the line clips the kerb
 * at the apex but keeps a safety buffer off the outer wall — mirrors K1999's
 * SideDistInt / SideDistExt.
 */
const SIDE_INT = 1.4;
const SIDE_EXT = 2.4;
/** K1999 multi-scale schedule: relaxation passes per scale = ITER_BASE·√step */
const ITER_BASE = 40;
/** gentle final low-pass on the lane parameter to kill residual jitter */
const LANE_SMOOTH = 2;

const GREEN = new THREE.Color(0x2ecc40);
const YELLOW = new THREE.Color(0xffd23c);
const RED = new THREE.Color(0xff3b30);

/**
 * Driving assist: an approximate racing line (centerline pulled toward
 * corner apexes) plus a speed-aware colored ribbon ahead of the car.
 * Green = the next corner works at your current speed, yellow = marginal,
 * red = brake now or you won't make it. Corner speeds come from the same
 * grip model the physics uses, so the advice matches the car.
 */
export class RacingLine {
  readonly base: THREE.Mesh;
  readonly ahead: THREE.Mesh;
  private linePts: { x: number; z: number; y: number }[] = [];
  private vMax: number[] = [];
  private aheadGeo: THREE.BufferGeometry;
  private disposables: { dispose(): void }[] = [];
  // per-frame scratch, allocated once (update() runs every frame at 60 Hz)
  private aheadDist = new Float32Array(AHEAD + 1);
  private aheadStatus = new Uint8Array(AHEAD + 1);

  constructor(private track: Track) {
    const s = track.samples;
    const m = s.length;

    // --- Racing line via the K1999 minimum-curvature algorithm --------------
    // (Rémi Coulom's TORCS driver; ref VDrift src/k1999.cpp.) The line is a
    // lane parameter tLane∈[0,1] across the track at each sample (0 = +n edge,
    // 1 = -n edge). Each relaxation puts a point on the chord through its
    // step-spaced neighbours, then offsets it laterally to the curvature that
    // is the distance-weighted blend of its neighbours' curvature — which
    // spreads the turn evenly (minimum curvature) and yields the out-in-out
    // line: wide entry, apex on the inside, wide exit. Iterating from coarse
    // steps down to fine propagates "run wide on entry/exit" across an entire
    // corner in one pass; a single-scale relaxation converges to this far too
    // slowly (which is why an earlier attempt only nudged toward the apex).
    const Lx = new Float64Array(m); // +n edge, tLane = 0
    const Lz = new Float64Array(m);
    const Rx = new Float64Array(m); // -n edge, tLane = 1
    const Rz = new Float64Array(m);
    const tx = new Float64Array(m); // current line point
    const tz = new Float64Array(m);
    const tLane = new Float64Array(m).fill(0.5);
    for (let i = 0; i < m; i++) {
      const p = s[i];
      Lx[i] = p.x + p.nx * p.wn;
      Lz[i] = p.z + p.nz * p.wn;
      Rx[i] = p.x - p.nx * p.wp;
      Rz[i] = p.z - p.nz * p.wp;
      tx[i] = Lx[i] + 0.5 * (Rx[i] - Lx[i]);
      tz[i] = Lz[i] + 0.5 * (Rz[i] - Lz[i]);
    }
    const updateXY = (i: number) => {
      tx[i] = Lx[i] + tLane[i] * (Rx[i] - Lx[i]);
      tz[i] = Lz[i] + tLane[i] * (Rz[i] - Lz[i]);
    };
    // signed inverse radius of the circle through (prev, the point (x,z), next)
    const rInv = (prev: number, x: number, z: number, next: number) => {
      const x1 = tx[next] - x;
      const z1 = tz[next] - z;
      const x2 = tx[prev] - x;
      const z2 = tz[prev] - z;
      const det = x1 * z2 - x2 * z1;
      const n1 = x1 * x1 + z1 * z1;
      const n2 = x2 * x2 + z2 * z2;
      const x3 = tx[next] - tx[prev];
      const z3 = tz[next] - tz[prev];
      const n3 = x3 * x3 + z3 * z3;
      const nnn = Math.sqrt(n1 * n2 * n3);
      return nnn < 1e-9 ? 0 : (2 * det) / nnn;
    };
    // move point i onto the chord prev→next, then offset to hit `target`
    // curvature, clamped so the apex (inside) hugs the kerb and the outside
    // keeps clear of the wall
    const adjust = (prev: number, i: number, next: number, target: number) => {
      const old = tLane[i];
      const width = Math.hypot(Lx[i] - Rx[i], Lz[i] - Rz[i]);
      const dxn = tx[next] - tx[prev];
      const dzn = tz[next] - tz[prev];
      const denom = dzn * (Rx[i] - Lx[i]) - dxn * (Rz[i] - Lz[i]);
      if (Math.abs(denom) < 1e-9) return;
      tLane[i] = (-dzn * (Lx[i] - tx[prev]) + dxn * (Lz[i] - tz[prev])) / denom;
      tLane[i] = clamp(tLane[i], 0, 1);
      updateXY(i);
      const dLane = 0.0001;
      const dx = dLane * (Rx[i] - Lx[i]);
      const dz = dLane * (Rz[i] - Lz[i]);
      const dR = rInv(prev, tx[i] + dx, tz[i] + dz, next);
      if (dR > 1e-9) {
        tLane[i] += (dLane / dR) * target;
        const out = Math.min(0.5, SIDE_EXT / width);
        const ins = Math.min(0.5, SIDE_INT / width);
        if (target >= 0) {
          if (tLane[i] < ins) tLane[i] = ins;
          if (1 - tLane[i] < out)
            tLane[i] = 1 - old < out ? Math.min(old, tLane[i]) : 1 - out;
        } else {
          if (tLane[i] < out)
            tLane[i] = old < out ? Math.max(old, tLane[i]) : out;
          if (1 - tLane[i] < ins) tLane[i] = 1 - ins;
        }
      }
      updateXY(i);
    };
    // multi-scale relaxation: coarse steps first so whole corners shift, then
    // halve the step to refine down to per-sample detail
    let maxStep = 1;
    while (maxStep * 8 < m) maxStep *= 2;
    for (let step = maxStep; step >= 1; step = Math.floor(step / 2)) {
      const passes = Math.max(1, Math.round(ITER_BASE * Math.sqrt(step)));
      for (let pass = 0; pass < passes; pass++) {
        for (let i = 0; i < m; i++) {
          const prev = (i - step + m) % m;
          const next = (i + step) % m;
          const pp = (i - 2 * step + m) % m;
          const nn = (i + 2 * step + m) % m;
          const ri0 = rInv(pp, tx[prev], tz[prev], i); // curvature at prev
          const ri1 = rInv(i, tx[next], tz[next], nn); // curvature at next
          const lPrev = Math.hypot(tx[i] - tx[prev], tz[i] - tz[prev]);
          const lNext = Math.hypot(tx[i] - tx[next], tz[i] - tz[next]);
          const sum = lPrev + lNext;
          const target = sum < 1e-9 ? 0 : (lNext * ri0 + lPrev * ri1) / sum;
          adjust(prev, i, next, target);
        }
      }
    }
    // gentle final smoothing of the lane parameter, then bake the line points
    const laneS = smoothLoop(Array.from(tLane), LANE_SMOOTH);
    for (let i = 0; i < m; i++) {
      const t = clamp(laneS[i], 0, 1);
      this.linePts.push({
        x: Lx[i] + t * (Rx[i] - Lx[i]),
        z: Lz[i] + t * (Rz[i] - Lz[i]),
        y: s[i].y, // ribbon rides the road surface (flat across, no banking)
      });
    }

    // curvature of the OPTIMIZED line (not the centerline) so the corner
    // speeds and the colored ribbon match the path the car is told to drive
    const lineCurv = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      const a = this.linePts[(i - 2 + m) % m];
      const b = this.linePts[i];
      const c = this.linePts[(i + 2) % m];
      const h1 = Math.atan2(b.x - a.x, b.z - a.z);
      const h2 = Math.atan2(c.x - b.x, c.z - b.z);
      const dh = wrapAngle(h2 - h1);
      const ds =
        Math.hypot(b.x - a.x, b.z - a.z) + Math.hypot(c.x - b.x, c.z - b.z);
      lineCurv[i] = dh / (ds || 1);
    }

    // max cornering speed per sample from the grip model:
    // v^2 * |curv| = GRIP_BASE + min(DOWNFORCE * v^2, DOWNFORCE_MAX)
    for (let i = 0; i < m; i++) {
      const c = Math.abs(lineCurv[i]);
      if (c <= DOWNFORCE * 1.05) {
        this.vMax.push(999); // downforce outgrows the demand: flat out
      } else {
        let v2 = GRIP_BASE / (c - DOWNFORCE);
        if (DOWNFORCE * v2 > DOWNFORCE_MAX) v2 = (GRIP_BASE + DOWNFORCE_MAX) / c;
        this.vMax.push(Math.sqrt(v2));
      }
    }

    this.base = this.buildBase();
    const { mesh, geo } = this.buildAhead();
    this.ahead = mesh;
    this.aheadGeo = geo;
  }

  private buildBase(): THREE.Mesh {
    const s = this.track.samples;
    const m = s.length;
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= m; i++) {
      const p = s[i % m];
      const l = this.linePts[i % m];
      pos.push(
        l.x + p.nx * BASE_W * 0.5, l.y + Y_BASE, l.z + p.nz * BASE_W * 0.5,
        l.x - p.nx * BASE_W * 0.5, l.y + Y_BASE, l.z - p.nz * BASE_W * 0.5,
      );
      if (i > 0) {
        const a = (i - 1) * 2;
        idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.13,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.disposables.push(geo, mat);
    return new THREE.Mesh(geo, mat);
  }

  private buildAhead() {
    const geo = new THREE.BufferGeometry();
    const pos = new THREE.Float32BufferAttribute(
      new Float32Array((AHEAD + 1) * 2 * 3),
      3,
    );
    // RGBA vertex colors: alpha drives the dash pattern and distance fade
    const col = new THREE.Float32BufferAttribute(
      new Float32Array((AHEAD + 1) * 2 * 4),
      4,
    );
    pos.setUsage(THREE.DynamicDrawUsage);
    col.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("position", pos);
    geo.setAttribute("color", col);
    const idx: number[] = [];
    for (let i = 0; i < AHEAD; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.disposables.push(geo, mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false; // positions move every frame
    return { mesh, geo };
  }

  /** recolor + reposition the guidance ribbon for the car's current state */
  update(carIdx: number, speedMs: number) {
    if (!this.ahead.visible) return;
    const s = this.track.samples;
    const m = s.length;
    const len = this.track.length;
    const pos = this.aheadGeo.getAttribute("position") as THREE.BufferAttribute;
    const col = this.aheadGeo.getAttribute("color") as THREE.BufferAttribute;

    // braking power available around the current speed, with safety margin
    const aero = Math.min(DOWNFORCE * speedMs * speedMs, DOWNFORCE_MAX);
    const brakeA = 0.85 * (GRIP_BASE + aero);
    const startDist = s[carIdx].dist;

    // distance of each ahead sample from the car; the ribbon itself begins
    // at the car's nose rather than under the chassis (dist is fully rewritten
    // each frame below, so no clear needed)
    const dist = this.aheadDist;
    for (let k = 0; k <= AHEAD; k++) {
      const i = (carIdx + NOSE_OFFSET + k) % m;
      const p = s[i];
      dist[k] = (p.dist - startDist + len) % len;
      const l = this.linePts[i];
      pos.setXYZ(k * 2, l.x + p.nx * LINE_W * 0.5, l.y + Y_AHEAD, l.z + p.nz * LINE_W * 0.5);
      pos.setXYZ(k * 2 + 1, l.x - p.nx * LINE_W * 0.5, l.y + Y_AHEAD, l.z - p.nz * LINE_W * 0.5);
    }

    // mark braking zones: for every corner ahead that is too fast for the
    // CURRENT speed, the red zone runs from its braking point (where you
    // must be on the brakes already) up to the corner itself; a yellow band
    // sits just before each braking point as a heads-up
    const status = this.aheadStatus; // 0 green, 1 yellow, 2 red
    status.fill(0); // reused buffer accumulates with max() below — clear first
    const yellowLead = Math.max(30, speedMs * 0.8);
    for (let k = 0; k <= AHEAD; k++) {
      const vm = this.vMax[(carIdx + NOSE_OFFSET + k) % m];
      if (speedMs <= vm) continue;
      const dBrake = (speedMs * speedMs - vm * vm) / (2 * brakeA);
      const zoneStart = dist[k] - dBrake;
      for (let j = 0; j <= k; j++) {
        if (dist[j] >= zoneStart) {
          if (status[j] < 2) status[j] = 2;
        } else if (dist[j] >= zoneStart - yellowLead && status[j] < 1) {
          status[j] = 1;
        }
      }
    }

    for (let k = 0; k <= AHEAD; k++) {
      const c = status[k] === 2 ? RED : status[k] === 1 ? YELLOW : GREEN;
      // dash pattern + soft fade-in at the nose and fade-out far ahead
      let a = k < 2 ? 0.35 + k * 0.3 : 0.95;
      a *= 1 - (k / AHEAD) ** 1.8;
      if (k % DASH_PERIOD >= DASH_ON) a = 0;
      col.setXYZW(k * 2, c.r, c.g, c.b, a);
      col.setXYZW(k * 2 + 1, c.r, c.g, c.b, a);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }

  setVisible(v: boolean) {
    this.base.visible = v;
    this.ahead.visible = v;
  }

  dispose() {
    this.disposables.forEach((d) => d.dispose());
  }
}

function clamp(v: number, lo: number, hi: number) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** moving average over a closed loop */
function smoothLoop(values: number[], radius: number): number[] {
  const n = values.length;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      sum += values[(i + k + n) % n];
    }
    out[i] = sum / (radius * 2 + 1);
  }
  return out;
}
