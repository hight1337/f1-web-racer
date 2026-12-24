import type { Sprite } from 'three';
import { TEAMS } from '../data/teams';
import { MASS, type Car } from '../sim/car';
import { Race, STEP, type Entry } from '../sim/race';
import { CarView, type CarLib } from '../view/carView';
import { disposeTag, nameTag } from '../view/nameTag';
import type { Stage } from '../view/stage';
import { Ghost, type GhostLap } from './ghost';
import type { Grid } from './grid';
import { read, write } from './storage';
import type { World } from './world';

/** what is drawn of one car at one moment */
export interface Pose {
  x: number;
  y: number;
  z: number;
  heading: number;
  heave: number;
  pitch: number;
  roll: number;
  steer: number;
  readonly spin: Float64Array;
  readonly travel: Float64Array;
}
const blank = (): Pose => ({
  x: 0,
  y: 0,
  z: 0,
  heading: 0,
  heave: 0,
  pitch: 0,
  roll: 0,
  steer: 0,
  spin: new Float64Array(4),
  travel: new Float64Array(4),
});
/** how far the springs give under the standing car */
const REST = (MASS * 9.81) / (4 * 168e3);
const TURN = 2 * Math.PI;
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const wrapAngle = (a: number) => a - TURN * Math.round(a / TURN);

function capture(e: Entry, p: Pose) {
  const c = e.car;
  p.x = c.x + e.off.x;
  p.y = c.y;
  p.z = c.z + e.off.z;
  p.heading = c.h + e.off.h;
  p.heave = c.hv + REST;
  p.pitch = c.pt;
  p.roll = c.rl;
  p.steer = c.steer;
  p.spin.set(c.ang);
  for (let i = 0; i < 4; i++) p.travel[i] = c.gy[i] - c.y;
}
function blend(a: Pose, b: Pose, f: number, out: Pose) {
  out.x = lerp(a.x, b.x, f);
  out.y = lerp(a.y, b.y, f);
  out.z = lerp(a.z, b.z, f);
  out.heading = a.heading + wrapAngle(b.heading - a.heading) * f;
  out.heave = lerp(a.heave, b.heave, f);
  out.pitch = lerp(a.pitch, b.pitch, f);
  out.roll = lerp(a.roll, b.roll, f);
  out.steer = lerp(a.steer, b.steer, f);
  for (let i = 0; i < 4; i++) {
    out.spin[i] = lerp(a.spin[i], b.spin[i], f);
    out.travel[i] = lerp(a.travel[i], b.travel[i], f);
  }
}

export interface SessionOptions {
  grid: Grid;
  laps: number;
  skill: number;
  care: number;
  seed: number;
  mode: 'race' | 'time';
  online: boolean;
}

/** One race together with its cars on screen. Physics runs in fixed ticks; the picture is blended between the last two. */
export class Session {
  readonly race: Race;
  readonly me: Entry;
  readonly online: boolean;
  readonly names: string[];
  readonly codes: string[];
  private readonly ghost: Ghost;
  private readonly ghostView: CarView | null = null;
  private readonly views: CarView[];
  private readonly tags: Sprite[] = [];
  private before: Pose[];
  private after: Pose[];
  private readonly shown: Pose[];

  constructor(
    private readonly stage: Stage,
    readonly world: World,
    lib: CarLib,
    o: SessionOptions,
  ) {
    const { cars, player } = o.grid,
      { scene } = stage;
    this.online = o.online;
    this.names = cars.map((c) => c.name);
    this.codes = cars.map((c) => c.code);
    this.race = new Race(world.track, {
      laps: o.laps,
      skill: o.skill,
      care: o.care,
      names: cars,
      player,
      seed: o.seed,
      mode: o.mode,
      line: world.line,
    });
    if (!this.race.me) throw new Error('The player has no place on the grid');
    this.me = this.race.me;
    this.views = this.race.entries.map((e) => {
      const v = new CarView(lib, TEAMS[e.team]);
      if (cars[e.id].human && e !== this.me) {
        const tag = nameTag(cars[e.id].name);
        this.tags.push(tag);
        v.root.add(tag);
      }
      scene.add(v.root);
      return v;
    });
    this.before = this.race.entries.map(blank);
    this.after = this.race.entries.map(blank);
    this.shown = this.race.entries.map(blank);
    this.race.entries.forEach((e, i) => {
      capture(e, this.before[i]);
      capture(e, this.after[i]);
    });
    const key = '.ghost.' + world.id;
    this.ghost = new Ghost(world.track, read<Partial<GhostLap>>(key, {}), (lap) => write(key, lap));
    if (o.mode === 'time') {
      this.ghostView = new CarView(lib, TEAMS[this.me.team]).ghost();
      this.ghostView.root.visible = false;
      scene.add(this.ghostView.root);
    }
  }

  /** my car as it is on screen now */
  get pose() {
    return this.shown[this.me.id];
  }
  /** call right after every tick of the race */
  capture() {
    [this.before, this.after] = [this.after, this.before];
    this.race.entries.forEach((e, i) => capture(e, this.after[i]));
  }
  recordGhost() {
    if (!this.race.autopilot) this.ghost.record(this.me, this.race.time);
  }
  /** seconds behind (+) or ahead of (-) my best lap */
  ghostDelta() {
    const { me, race } = this;
    return me.lap >= 0 ? this.ghost.delta(me.car.near.s, race.time - me.lapStart) : null;
  }

  /** put the cars where they are `f` of the way through the current tick */
  place(f: number, now: number) {
    this.race.entries.forEach((e, i) => {
      const o = this.shown[i],
        v = this.views[i],
        c = e.car;
      blend(this.before[i], this.after[i], f, o);
      v.root.position.set(o.x, o.y, o.z);
      v.root.rotation.y = o.heading;
      v.setBody(o.heave, -o.pitch, o.roll);
      v.setWheels(o.steer, o.spin, o.travel);
      v.setDrs(c.drs);
      v.setRain(c.brk > 0.3 && c.speed > 25 && ((now / 90) & 1) === 0);
      v.root.visible = !(e.ghost > 0 && ((now / 110) & 1) === 0);
    });
    if (this.ghostView) this.placeGhost(this.ghostView, f, this.me.car);
  }
  private placeGhost(v: CarView, f: number, mine: Car) {
    const { me, race } = this,
      t = race.time - (1 - f) * STEP - me.lapStart,
      p = me.lap >= 0 && !race.autopilot ? this.ghost.at(t) : null;
    // hidden when it would sit inside my own car
    v.root.visible = !!p && Math.hypot(p.x - mine.x, p.z - mine.z) >= 3;
    if (!p) return;
    v.root.position.set(p.x, p.y, p.z);
    v.root.rotation.y = p.h;
  }
  /** far cars get simpler models */
  setDetail() {
    const cam = this.stage.camera.position,
      limit = this.stage.preset.carDetail;
    this.views.forEach((v, i) => v.setDetail(Math.hypot(this.shown[i].x - cam.x, this.shown[i].z - cam.z) > limit));
  }

  dispose() {
    for (const v of [...this.views, this.ghostView]) {
      if (!v) continue;
      this.stage.scene.remove(v.root);
      v.dispose();
    }
    this.tags.forEach(disposeTag);
  }
}
