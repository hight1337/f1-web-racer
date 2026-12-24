import { ARCADE, ARCADE_GRIP, Car, type Controls } from './car';
import { collide } from './contact';
import { Driver, type Rival } from './ai';
import { racingLine, type Line } from './line';
import { DS, type Track } from './track';

export const STEP = 1 / 60;
export interface Entry extends Rival {
  id: number;
  team: number;
  name: string;
  driver: Driver | null;
  lap: number;
  lastS: number;
  pos: number;
  lapStart: number;
  laps: number[];
  best: number;
  last: number;
  valid: boolean;
  done: number;
  penalty: number;
  warn: number;
  offT: number;
  /** where and when all four wheels left the track */ left: { t: number; p: number } | null;
  stuck: number;
  ghost: number;
  drsOk: boolean;
  drsOn: boolean;
  gap: number;
  hit: number;
  splits: number[];
  sector: number;
  /** race time at every 40 m of the distance covered */ marks: number[];
  /** driven on another computer: fed by src/net/sync.ts */ remote: boolean;
  /** last pedals and wheel received */ inp: Controls;
  /** ticks since the last packet */ age: number;
  /** what the eye still has to catch up after a correction */ off: Offset;
}
export interface Offset {
  x: number;
  z: number;
  h: number;
  vx: number;
  vz: number;
  vh: number;
}
/** ticks without news after which the computer driver keeps a remote car on the road */ const LOST = 36;
export type RaceEvent =
  | { t: 'light'; n: number }
  | { t: 'go' }
  | { t: 'lap'; e: Entry; time: number; best: boolean; valid: boolean }
  | { t: 'finish'; e: Entry }
  | { t: 'warn'; e: Entry; n: number; pen: boolean }
  | { t: 'hit'; a: Entry; b?: Entry; v: number; x: number; z: number }
  | { t: 'drs'; e: Entry }
  | { t: 'reset'; e: Entry }
  | { t: 'jump'; e: Entry };
export interface Setup {
  laps: number;
  skill: number;
  /** 0..1: how much the field waits for a slower player and chases a quicker one */ care?: number;
  names: { name: string; team: number; /** driven by a person */ human?: boolean }[];
  player: number;
  seed: number;
  mode: 'race' | 'time';
  /** the racing line, when somebody has worked it out already */ line?: Line;
}

export class Race {
  time = 0;
  clock = -6;
  /** ticks since the race was set up; the shared clock of an online race */ ticks = 0;
  lights = 0;
  started = false;
  over = false;
  readonly entries: Entry[] = [];
  order: Entry[] = [];
  events: RaceEvent[] = [];
  readonly line: Line;
  bestLap = Infinity;
  private hold: number;
  private seed: number;
  readonly ctl: Controls = { throttle: 0, brake: 0, steer: 0, drs: false };
  private finished = 0;
  autopilot = false;
  readonly me: Entry | null;
  constructor(
    readonly track: Track,
    readonly cfg: Setup,
  ) {
    this.seed = cfg.seed;
    this.line = cfg.line ?? racingLine(track);
    this.hold = 0.4 + this.rnd() * 1.8;
    const n = cfg.names.length;
    cfg.names.forEach((d, id) => {
      const car = new Car(track),
        g = track.grid(id),
        isMe = id === cfg.player,
        lone = cfg.mode === 'time',
        human = isMe || !!d.human;
      let s = g.s;
      if (lone) {
        s = track.length - this.runUp();
        const i = track.at(Math.round(s / DS)),
          p = track.point(s, 0);
        car.place(p, Math.min(55, this.line.v[i] * 0.85));
      } else car.place(g);
      // the front rows are quicker, but only slightly, so places change
      const skill = Math.min(
        1.02,
        cfg.skill * (1.012 - 0.032 * (id / Math.max(1, n - 1)) + (this.rnd() - 0.5) * 0.022),
      );
      const e: Entry = {
        id,
        car,
        human,
        team: d.team,
        name: d.name,
        prog: s - track.length,
        lap: -1,
        lastS: s,
        pos: id + 1,
        lapStart: 0,
        laps: [],
        best: Infinity,
        last: 0,
        valid: true,
        done: 0,
        penalty: 0,
        warn: 0,
        offT: 0,
        left: null,
        stuck: 0,
        ghost: 0,
        drsOk: false,
        drsOn: false,
        gap: 0,
        hit: 0,
        splits: [],
        sector: 0,
        marks: [],
        remote: false,
        inp: { throttle: 0, brake: 0, steer: 0, drs: false },
        age: 0,
        off: { x: 0, z: 0, h: 0, vx: 0, vz: 0, vh: 0 },
        driver: new Driver(car, track, this.line, isMe ? 0.93 : skill, () => this.rnd()),
      };
      e.driver!.offset = lone ? 0 : car.near.lat - this.line.lat[car.near.i];
      if (human) {
        Object.assign(car.assist, ARCADE);
        car.grip = ARCADE_GRIP;
      }
      this.entries.push(e);
    });
    this.me = this.entries[cfg.player] ?? null;
    this.order = [...this.entries];
    if (cfg.mode === 'time') {
      this.started = true;
      this.clock = 0;
    }
  }
  rnd() {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  tick() {
    const dt = STEP,
      T = this.track,
      E = this.entries,
      len = T.length;
    this.clock += dt;
    this.ticks++;
    if (!this.started) {
      const n = Math.max(0, Math.min(5, Math.floor(this.clock + 5.5)));
      if (n !== this.lights) {
        this.lights = n;
        this.events.push({ t: 'light', n });
      }
      if (this.clock > this.hold) {
        this.started = true;
        this.lights = 0;
        this.clock = 0;
        this.events.push({ t: 'go' });
      }
    } else this.time += dt;
    const go = this.started;
    // --- slipstream and DRS
    for (const e of E) {
      let tow = 0;
      const c = e.car;
      for (const o of E) {
        if (o === e || o.ghost > 0) continue;
        let d = o.prog - e.prog;
        d -= len * Math.round(d / len);
        if (d > 4 && d < 60)
          tow = Math.max(tow, (1 - (d - 4) / 56) * Math.max(0, 1 - Math.abs(o.car.near.lat - c.near.lat) / 2.6));
      }
      c.tow += (tow * Math.min(1, c.speed / 45) - c.tow) * 0.08;
      const i = c.near.i,
        z = T.drs.find((q) => {
          const a = (i - q.from + T.n) % T.n,
            w = (q.to - q.from + T.n) % T.n;
          return a < w;
        }),
        det = T.drs.some((q) => (i - q.detect + T.n) % T.n < 6);
      if (det) {
        let g = 9;
        for (const o of E) {
          if (o === e || o.done) continue;
          let d = o.prog - e.prog;
          d -= len * Math.round(d / len);
          if (d > 0) g = Math.min(g, d / Math.max(10, c.speed));
        }
        const ok = this.cfg.mode === 'time' || (g < 1 && e.lap >= 1);
        if (ok && !e.drsOk) this.events.push({ t: 'drs', e });
        e.drsOk = ok;
      }
      if (!z && !det && e.drsOk && !this.beforeZone(i)) e.drsOk = false;
      e.drsOn = !!z && e.drsOk;
    }
    if (this.ticks % 20 === 0) this.pacing();
    // --- drive
    for (const e of E) {
      const mine = e === this.me && !e.done && !this.autopilot;
      let inp = this.ctl;
      if (e.remote && e.age++ < LOST) inp = e.inp;
      else if (!mine) {
        e.driver!.drive(e, E, dt, go, e.drsOn);
        inp = e.driver!.inp;
        if (e.done) {
          inp.throttle = Math.min(inp.throttle, e.car.speed > 45 ? 0 : 0.4);
        }
      } else if (!go) inp = { ...this.ctl, throttle: 0, brake: 1 };
      const drs = inp.drs && (e.drsOn || e.remote);
      e.car.tick({ ...inp, drs, hold: !go }, dt);
      if (e.car.hitV > 0.6) {
        this.events.push({ t: 'hit', a: e, v: e.car.hitV, x: e.car.hitX, z: e.car.hitZ });
        e.hit = Math.max(e.hit, e.car.hitV);
      }
      if (e.ghost > 0) e.ghost -= dt;
    }
    for (let a = 0; a < E.length; a++)
      for (let b = a + 1; b < E.length; b++) {
        if (E[a].ghost > 0 || E[b].ghost > 0 || (E[a].remote && E[b].remote)) continue;
        const v = collide(E[a].car, E[b].car, E[a].human ? 0.25 : 0.55, E[b].human ? 0.25 : 0.55);
        if (v > 0.4)
          this.events.push({
            t: 'hit',
            a: E[a],
            b: E[b],
            v,
            x: (E[a].car.x + E[b].car.x) / 2,
            z: (E[a].car.z + E[b].car.z) / 2,
          });
      }
    for (const e of E) this.score(e, dt);
    this.order.sort((a, b) =>
      a.done && b.done ? a.done + a.penalty - b.done - b.penalty : a.done ? -1 : b.done ? 1 : b.prog - a.prog,
    );
    this.order.forEach((e, k) => {
      e.pos = k + 1;
    });
  }
  /** The field stays within reach. Bots far ahead of the nearest person ease off, those far behind push harder.
   *  The first cars are allowed the longest lead, so winning still has to be earned. */
  private pacing() {
    const care = this.cfg.care ?? 0;
    if (!care || !this.started) return;
    const people = this.entries.filter((e) => e.human && !e.done);
    if (!people.length) return;
    for (const e of this.entries) {
      if (e.human || !e.driver) continue;
      let p = people[0];
      for (const q of people) if (Math.abs(q.prog - e.prog) < Math.abs(p.prog - e.prog)) p = q;
      const lead = (e.prog - p.prog) / Math.max(35, p.car.speed),
        free = -0.9 + Math.max(0, p.pos - e.pos) * 0.55,
        k =
          lead > free
            ? 1 - Math.min(0.28, (lead - free) * 0.16) * care
            : lead < -1.2
              ? 1 + Math.min(0.09, (-lead - 1.2) * 0.03) * care
              : 1;
      e.driver.pace += (k - e.driver.pace) * 0.12;
    }
  }
  private beforeZone(i: number) {
    return this.track.drs.some(
      (q) => (i - q.detect + this.track.n) % this.track.n < ((q.from - q.detect + this.track.n) % this.track.n) + 2,
    );
  }
  private score(e: Entry, dt: number) {
    const T = this.track,
      len = T.length,
      c = e.car,
      s = c.near.s;
    let d = s - e.lastS;
    d -= len * Math.round(d / len);
    e.lastS = s;
    const before = e.prog;
    e.prog += d;
    if (!this.started) return;
    const lap = Math.floor(e.prog / len);
    if (lap > e.lap && !e.done) {
      const frac = d > 0 ? (e.prog - lap * len) / Math.max(d, 1e-6) : 0,
        now = this.time - frac * dt;
      if (e.lap >= 0) {
        const t = now - e.lapStart;
        e.laps.push(t);
        e.last = t;
        const best = e.valid && t < this.bestLap;
        if (e.valid) {
          e.best = Math.min(e.best, t);
          if (best) this.bestLap = t;
        }
        this.events.push({ t: 'lap', e, time: t, best, valid: e.valid });
      }
      e.lap = lap;
      e.lapStart = now;
      e.valid = true;
      e.splits = [];
      e.sector = 0;
      if (!e.remote) this.checkFinish(e, now);
    } else if (e.lap >= 0 && !e.done) {
      const f = (e.prog - e.lap * len) / len,
        k = f > 0.66 ? 2 : f > 0.33 ? 1 : 0;
      if (k > e.sector) {
        e.splits.push(this.time - e.lapStart);
        e.sector = k;
      }
    }
    for (let k = Math.max(0, Math.floor(before / 40) + 1); k <= e.prog / 40; k++)
      if (e.marks[k] === undefined) e.marks[k] = this.time;
    // track limits: only a cut that gained time counts. Sliding wide already costs enough
    if (c.wheelsOff === 4) {
      e.offT += dt;
      e.left ??= { t: this.time, p: e.prog };
    } else if (c.wheelsOff < 2 && e.left) {
      const o = e.left,
        i = c.near.i,
        vl = this.line.v[i];
      e.left = null;
      const long = e.offT > 0.25;
      e.offT = 0;
      let ideal = 0;
      for (let p = o.p; p < e.prog && ideal < 60; p += DS) ideal += DS / this.line.v[T.at(Math.round((p % len) / DS))];
      if (long && !e.done && e === this.me && ideal - (this.time - o.t) + Math.max(0, c.speed - vl) * 0.03 > 0.12) {
        e.valid = false;
        e.warn++;
        const pen = e.warn > 3 && this.cfg.mode === 'race';
        if (pen) e.penalty += 5;
        this.events.push({ t: 'warn', e, n: e.warn, pen });
      }
    }
    const lost = c.speed < 2.5 || Math.cos(c.h - Math.atan2(T.tx[c.near.i], T.tz[c.near.i])) < 0;
    e.stuck = lost ? e.stuck + dt : 0;
    if (e.stuck > 3.2 && !e.remote && (e !== this.me || this.autopilot || e.done) && this.time > 4) this.reset(e);
  }
  private checkFinish(e: Entry, now: number) {
    if (this.cfg.mode !== 'race' || e.done || e.lap < this.cfg.laps) return;
    e.done = now;
    this.finished++;
    this.events.push({ t: 'finish', e });
    if (e === this.me || this.finished === this.entries.length) this.over = true;
  }
  /** another computer takes over this car, or gives it to me. If its driver left right after the line, the finish still counts */
  setRemote(e: Entry, remote: boolean) {
    e.remote = remote;
    if (!remote) this.checkFinish(e, e.lapStart);
  }
  /** a flying lap begins on the last straight, clear of the corner before it */
  private runUp() {
    const t = this.track;
    let m = 60;
    while (m < 260 && Math.abs(t.k[t.at(-Math.round((m + 24) / DS))]) < 1 / 900) m += DS;
    return m;
  }
  reset(e: Entry) {
    const s = e.car.near.s + 4,
      i = this.track.at(Math.round(s / DS));
    e.car.place(this.track.point(s, this.line.lat[i]), 14);
    e.stuck = 0;
    e.offT = 0;
    e.left = null;
    e.ghost = 2.5;
    if (e.driver) {
      e.driver.offset = 0;
      e.driver.fresh = 0;
    }
    this.events.push({ t: 'reset', e });
  }
  /** the owner of a remote car reports its finish */
  finish(e: Entry, time: number, best: number, penalty: number) {
    if (e.done) return;
    e.done = time;
    e.penalty = penalty;
    if (best > 0) e.best = best;
    this.finished++;
    this.events.push({ t: 'finish', e });
  }
  /** seconds behind another entry: how long ago it passed the place where this one is now */
  gapTo(e: Entry, o: Entry) {
    const k = Math.min(e.marks.length, o.marks.length) - 1;
    return k > 0 && o.marks[k] !== undefined
      ? Math.max(0, (e.marks[k] ?? this.time) - o.marks[k])
      : Math.max(0, (o.prog - e.prog) / Math.max(20, e.car.speed));
  }
}
