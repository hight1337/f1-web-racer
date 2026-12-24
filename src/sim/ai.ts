import { cornerG, LOCK, type Car, type Controls } from './car';
import type { Line } from './line';
import { DS, type Track } from './track';

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** steering input that points the car along a bend of curvature k */
export function steerFor(c: Car, k: number): number {
  const v = Math.max(c.vx, 1),
    a = (k * v * v) / (9.81 * 0.96 * cornerG(v)),
    b = (k * 3.05 * (1 + (v / 17) ** 1.45)) / LOCK,
    m = clamp((v - 6) / 9, 0, 1);
  return clamp(b + (a - b) * m, -1, 1);
}
export interface Rival {
  car: Car;
  prog: number;
  out?: boolean;
  /** people brake earlier and wander more: give them room */ human: boolean;
}

export class Driver {
  readonly inp: Controls = { throttle: 0, brake: 0, steer: 0, drs: false };
  offset = 0;
  private side = 0;
  private sideT = 0;
  private slipUp = 0;
  private mistakeT = 8;
  private react: number;
  bold: number;
  wantLat = 0;
  /** effort set by the race: keeps the field within reach of the player */ pace = 1;
  /** seconds after the start in which everybody keeps to their own lane */ fresh = 11;
  /** skill .8 .. 1: share of the car's limit this driver uses */
  constructor(
    readonly car: Car,
    readonly track: Track,
    readonly line: Line,
    public skill: number,
    private rnd: () => number,
  ) {
    this.react = 0.16 + rnd() * 0.22;
    this.bold = 0.3 + rnd() * 0.7;
    this.car.assist.steer = 1;
  }

  drive(me: Rival, all: Rival[], dt: number, go: boolean, drs: boolean) {
    const c = this.car,
      t = this.track,
      L = this.line,
      inp = this.inp,
      v = Math.max(c.speed, 0.1);
    inp.drs = drs;
    if (!go) {
      inp.throttle = 0;
      inp.brake = 1;
      inp.steer = 0;
      return;
    }
    if (this.react > 0) {
      this.react -= dt;
      return;
    }
    this.fresh -= dt;
    const i = c.near.i,
      lat = c.near.lat,
      len = t.length,
      lineLat = t.mix(L.lat, i, c.near.t);
    let vmax = 200;
    // small human errors: now and then a corner is taken a touch too fast or too slow
    if ((this.mistakeT -= dt) < 0) {
      this.mistakeT = 5 + this.rnd() * 9;
      this.slipUp = (this.rnd() - 0.55) * 0.05 * (1.15 - this.skill) * 5;
    }
    // --- traffic
    let lo = -t.mix(t.wr, i, c.near.t) + 1.15,
      hi = t.mix(t.wl, i, c.near.t) - 1.15,
      block: Rival | null = null,
      bg = 1e9;
    const mine = clamp(lineLat + this.offset, lo, hi);
    for (const o of all) {
      if (o === me || o.out) continue;
      let d = o.prog - me.prog;
      d -= len * Math.round(d / len);
      const oi = o.car.near.i,
        w = o.car.worldV(),
        drift = clamp((w.x * t.tz[oi] - w.z * t.tx[oi]) * 0.22, -0.7, 0.7),
        now = o.car.near.lat,
        ol = now + drift,
        dv = v - o.car.speed,
        room = o.human ? 2.75 : 2.5;
      if (Math.abs(d) < 6.2 + clamp(Math.abs(dv) * 0.25, 0, 2.5)) {
        if (now > lat) hi = Math.min(hi, ol - room);
        else lo = Math.max(lo, ol + room);
        if (Math.abs(d) < 5.3 || Math.abs(now - lat) > 2) continue;
      }
      const reach = 9 + v * 0.22 + Math.max(0, dv) * 1.5;
      if (d > 0 && d < reach + 20 && d < bg && Math.abs(ol - lat) < 2.5) {
        bg = d;
        block = o;
      }
      if (d > 0 && d < 9 + Math.max(0, dv) && Math.abs(ol - lat) >= 2.0) {
        if (now > lat) hi = Math.min(hi, ol - room);
        else lo = Math.max(lo, ol + room);
      }
    }
    this.sideT -= dt;
    let goal = this.fresh > 0 ? this.offset * 0.9 : 0,
      rate = this.fresh > 0 ? 0.5 : 1.6;
    if (block) {
      const ol = block.car.near.lat,
        dv = v - block.car.speed,
        near = 9 + v * 0.22 + Math.max(0, dv) * 1.5;
      if (bg < near) {
        if (this.sideT <= 0 || !this.side) {
          // room on each side, preferring the inside of the next bend
          let turn = 0;
          for (let j = 0; j < 130; j += 4) turn += L.k[t.at(i + j)] * (1 - j / 160);
          const rl = t.wl[i] - 1.1 - (ol + 2.35),
            rr = ol - 2.35 + t.wr[i] - 1.1,
            pl = rl + clamp(turn * 60, -3, 3),
            pr = rr - clamp(turn * 60, -3, 3);
          this.side = rl < 0 && rr < 0 ? 0 : pl > pr && rl > 0 ? 1 : rr > 0 ? -1 : 1;
          this.sideT = 1.6;
        }
        const bend = Math.abs(t.k[t.at(i + Math.round((v * 0.4) / DS))]) > 1 / 90,
          vt = L.v[t.at(i + 6)],
          keen = (dv > -1.5 || v < vt * 0.9) && (this.pace > 0.97 || block.human); // a bot that is waiting for the player stays in line
        if (this.side && keen && (!bend || (bg < 7 && !block.human))) {
          goal = ol + this.side * 2.85 - lineLat;
          rate = 3.4;
        }
        if (Math.abs(ol - lat) < 2.05) {
          const gap = bg - (block.human ? 7 : 6);
          vmax = Math.min(
            vmax,
            block.car.speed + Math.min(0, block.car.ax) * 0.14 + clamp(gap * (0.8 + this.bold * 0.3) - 0.8, -9, 25),
          );
        }
      } else goal = clamp(ol - lineLat, -1, 1); // tuck into the slipstream
    } else this.side = 0;
    if (lo > hi) {
      const m = (lo + hi) / 2;
      lo = hi = clamp(m, -t.wr[i] + 1, t.wl[i] - 1);
      vmax = Math.min(vmax, L.v[i] * 0.9);
    }
    this.offset += clamp(goal - this.offset, -rate * dt, rate * dt);
    if (mine < lo) this.offset += Math.min(lo - mine, 4.5 * dt);
    if (mine > hi) this.offset += Math.max(hi - mine, -4.5 * dt);
    // --- steering: aim at a point ahead, plus the bend the line has here
    const ahead = 5 + v * 0.36,
      q = c.near.s + ahead,
      j0 = Math.floor(q / DS),
      jf = q / DS - j0,
      j = t.at(j0),
      tl = clamp(t.mix(L.lat, j, jf) + this.offset, -t.wr[j] + 0.9, t.wl[j] - 0.9),
      p = t.point(q, tl);
    this.wantLat = tl;
    const dx = p.x - c.x,
      dz = p.z - c.z,
      d = Math.hypot(dx, dz),
      wv = c.worldV(),
      dirv = v > 5 ? Math.atan2(wv.x, wv.z) : c.h,
      a = Math.atan2(Math.sin(Math.atan2(dx, dz) - dirv), Math.cos(Math.atan2(dx, dz) - dirv));
    inp.steer = steerFor(c, clamp((2 * Math.sin(a)) / d, -0.2, 0.2));
    // --- pedals
    const grip = this.skill * this.pace * (1 + this.slipUp) * (1 - 0.35 * c.dirt),
      look = t.at(i + Math.round((v * 0.14) / DS) + 1),
      off = 1 - 0.01 * Math.abs(lat - lineLat);
    let vt = Math.min(L.v[i], L.v[look]) * Math.sqrt(grip) * off;
    if (L.v[look] > 99) vt = 200;
    vt = Math.min(vt, vmax);
    if (Math.abs(lat - lineLat - this.offset) > 3) vt = Math.min(vt, Math.max(18, L.v[look] * 0.85));
    const e = vt - v,
      slide = Math.max(c.slip[2], c.slip[3]);
    if (e < -0.4) {
      // brake with what steering leaves over, easing off towards the apex
      const u = clamp((Math.abs(L.k[i]) * v * v) / 9.81 / cornerG(v), 0, 0.95);
      inp.brake = clamp(-e * 0.4, 0, 1) * Math.max(0.3, Math.sqrt(1 - u * u));
      inp.throttle = 0;
    } else {
      inp.brake = 0;
      inp.throttle = clamp(0.25 + e * 0.5, 0, 1) * clamp(2.3 - slide * 1.1, 0.25, 1);
    }
  }
}
