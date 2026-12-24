import { describe, expect, it } from 'vitest';
import { TRACKS } from '../data/tracks';
import { Car, FULL_ASSIST, ARCADE, ARCADE_GRIP, type Controls } from './car';
import { collide } from './contact';
import { racingLine } from './line';
import { Race, STEP } from './race';
import { Surf, Track } from './track';

const make = (id: string) => new Track(TRACKS[id].data, TRACKS[id].tune),
  monza = make('monza');
const go = (c: Car, i: Partial<Controls>, sec: number, each?: () => void) => {
  for (let t = 0; t < sec; t += STEP) {
    c.tick({ throttle: 0, brake: 0, steer: 0, drs: false, ...i });
    each?.();
  }
};
/** endless flat road */
const flat = Object.assign(Object.create(Track.prototype), {
  n: 10,
  length: 20,
  tx: [0],
  tz: [1],
  k: [0],
  slope: [0],
  bank: [0],
  bl: [1e9],
  br: [1e9],
  at: () => 0,
  mix: (a: number[]) => a[0],
  surface: () => Surf.Road,
  height: () => 0,
  near: (_x: number, z: number, _h: number, o: { i: number; t: number; lat: number; s: number }) =>
    Object.assign(o, { i: 0, t: 0, lat: 0, s: z }),
}) as Track;
const car = (v = 0) => {
  const c = new Car(flat);
  c.place({ x: 0, z: 0, h: 0 }, v);
  return c;
};

describe('car', () => {
  it('accelerates and stops like a formula car', () => {
    const c = car();
    let t100 = 0,
      t = 0;
    go(c, { throttle: 1 }, 12, () => {
      t += STEP;
      if (!t100 && c.kmh >= 100) t100 = t;
    });
    expect(t100).toBeGreaterThan(1.9);
    expect(t100).toBeLessThan(3.1);
    expect(c.kmh).toBeGreaterThan(310);
    const z = c.z;
    go(c, { brake: 1, hold: true }, 5);
    expect(c.z - z).toBeLessThan(150);
    expect(c.kmh).toBeLessThan(2);
  });
  it('stays on the grid while the brakes are held', () => {
    const c = car();
    go(c, { brake: 1, hold: true }, 4);
    expect(Math.abs(c.z)).toBeLessThan(0.05);
  });
  it('reverses when the brake is held at standstill', () => {
    const c = car();
    go(c, { brake: 1 }, 2);
    expect(c.vx).toBeLessThan(-1);
  });
  it.each([80, 160, 240, 300])('holds full lock at %i km/h without spinning', (v) => {
    const c = car(v / 3.6);
    let slip = 0;
    go(c, { steer: 1, throttle: 0.6 }, 2.5, () => {
      slip = Math.max(slip, Math.abs(Math.atan2(c.vy, c.vx)));
    });
    expect(slip).toBeLessThan(0.2);
    expect(c.r).toBeGreaterThan(0.2);
  });
  it('slides without help when the throttle is floored in a slow corner', () => {
    const run = (tc: number) => {
      const c = car(20);
      c.assist = { ...FULL_ASSIST, tc, steer: tc };
      let s = 0;
      go(c, { steer: 0.8, throttle: 1 }, 2.5, () => {
        s = Math.max(s, Math.abs(Math.atan2(c.vy, c.vx)));
      });
      return s;
    };
    expect(run(0)).toBeGreaterThan(run(1) * 1.5);
  });
  it('keeps momentum when two cars touch', () => {
    const a = car(50),
      b = car(40);
    b.z = 4.6;
    const p = a.worldV().z + b.worldV().z;
    expect(collide(a, b)).toBeGreaterThan(5);
    expect(a.worldV().z + b.worldV().z).toBeCloseTo(p, 3);
    expect(b.worldV().z).toBeGreaterThan(44);
  });
  it('cannot leave through the barrier', () => {
    const c = new Car(monza),
      p = monza.point(400, 0);
    c.place({ ...p, h: p.h + 0.7 }, 70);
    let far = 0;
    go(c, { throttle: 1 }, 4, () => {
      far = Math.max(far, Math.abs(c.near.lat) - Math.max(monza.bl[c.near.i], monza.br[c.near.i]));
    });
    expect(far).toBeLessThan(0.5);
  });
});
describe.each(Object.keys(TRACKS))('%s', (id) => {
  const t = make(id),
    l = racingLine(t);
  it('has a closed lap and a line inside the road', () => {
    for (let i = 0; i < t.n; i++) {
      expect(l.lat[i]).toBeLessThan(t.wl[i]);
      expect(l.lat[i]).toBeGreaterThan(-t.wr[i]);
      expect(t.bl[i]).toBeGreaterThan(t.wl[i] + 1);
      expect(t.br[i]).toBeGreaterThan(t.wr[i] + 1);
      expect(l.v[i]).toBeGreaterThan(8);
    }
    expect(Math.hypot(t.x[0] - t.x[t.n - 1], t.z[0] - t.z[t.n - 1])).toBeLessThan(3);
  });
  it('is raced to the end by a full grid', () => {
    const r = new Race(t, {
      laps: 2,
      skill: 0.95,
      names: Array.from({ length: 10 }, (_, i) => ({ name: 'D' + i, team: i })),
      player: -1,
      seed: 11,
      mode: 'race',
    });
    let resets = 0;
    for (let k = 0; k < 60 * 330 && !r.over; k++) {
      r.tick();
      for (const e of r.events) if (e.t === 'reset') resets++;
      r.events.length = 0;
    }
    expect(r.over).toBe(true);
    expect(resets).toBeLessThanOrEqual(2);
    for (const e of r.entries) {
      expect(e.laps.length).toBe(2);
      expect(Number.isFinite(e.car.x)).toBe(true);
    }
    expect(new Set(r.order.map((e) => e.pos)).size).toBe(10);
  }, 60000);
});

it('quick left-right taps turn the path, they do not spin the car', () => {
  for (const kmh of [80, 160, 240, 320])
    for (const steerHelp of [0, 0.6, 1]) {
      const c = car(kmh / 3.6);
      c.assist = { ...FULL_ASSIST, steer: steerHelp };
      let slip = 0,
        st = 0;
      for (let i = 0; i < 120; i++) {
        const key = i < 90 ? (Math.floor(i / 15) % 2 ? -1 : 1) : 0;
        st += Math.max(-0.125, Math.min(0.125, key - st));
        c.tick({ throttle: 0.4, brake: 0, steer: st, drs: false });
        slip = Math.max(slip, Math.abs(Math.atan2(c.vy, c.vx)) * 57.3);
      }
      expect(slip).toBeLessThan(4);
    }
});

it('a car stuck in gravel can drive out', () => {
  const c = car();
  c.assist = { ...FULL_ASSIST };
  const surface = flat.surface;
  flat.surface = () => Surf.Gravel;
  try {
    go(c, { throttle: 1 }, 5);
  } finally {
    flat.surface = surface;
  }
  expect(c.kmh).toBeGreaterThan(12);
});
it('the car answers the wheel within a tenth of a second', () => {
  for (const kmh of [50, 100, 250]) {
    const c = car(kmh / 3.6);
    go(c, { steer: 1, throttle: 0.3 }, 0.1);
    expect(c.r * 57.3).toBeGreaterThan(20);
  }
});
it('the player car turns without sliding away while a pedal is held to the floor', () => {
  for (const kmh of [70, 160])
    for (const pedal of [{ throttle: 1 }, { brake: 1 }]) {
      const c = car(kmh / 3.6);
      c.assist = { ...ARCADE };
      c.grip = ARCADE_GRIP;
      go(c, { steer: 1, ...pedal }, 0.4);
      expect(c.r * 57.3).toBeGreaterThan(20);
      expect(Math.abs(Math.atan2(c.vy, c.vx)) * 57.3).toBeLessThan(15);
    }
});

describe('fair play', () => {
  /** carry the car across the inside of the first chicane at a given speed and count the warnings */
  const cut = (v: number) => {
    const r = new Race(monza, {
        laps: 3,
        skill: 0.9,
        names: [{ name: '', team: 0 }],
        player: 0,
        seed: 1,
        mode: 'race',
      }),
      e = r.me!;
    r.started = true;
    r.time = 30;
    let k0 = 0,
      best = 0;
    for (let i = 0; i < monza.n; i++) {
      const a = monza.point(i * 2, 0),
        b = monza.point(i * 2 + 90, 0),
        m = monza.point(i * 2 + 45, 0),
        d = Math.abs((b.x - a.x) * (m.z - a.z) - (b.z - a.z) * (m.x - a.x)) / Math.hypot(b.x - a.x, b.z - a.z);
      if (d > best) {
        best = d;
        k0 = i;
      }
    }
    const a = monza.point(k0 * 2, 0),
      b = monza.point(k0 * 2 + 90, 0),
      len = Math.hypot(b.x - a.x, b.z - a.z),
      h = Math.atan2(b.x - a.x, b.z - a.z);
    let n = 0;
    e.lastS = k0 * 2;
    e.prog = k0 * 2;
    e.lap = 0;
    for (let d = 0; d < len + 12; d += v / 60) {
      const over = Math.max(0, d - len),
        p = over
          ? monza.point(k0 * 2 + 90 + over, 0)
          : { x: a.x + ((b.x - a.x) * d) / len, z: a.z + ((b.z - a.z) * d) / len, h };
      e.car.place(p, v);
      r.tick();
      n += r.events.filter((q) => q.t === 'warn').length;
      r.events.length = 0;
    }
    return n;
  };
  it('a cut that gains time is noticed, a slow trip over the grass is not', () => {
    expect(cut(75)).toBe(1);
    expect(cut(9)).toBe(0);
  });
  it('the field waits for a slow player, but not at the highest level', () => {
    const lead = (care: number) => {
      const r = new Race(monza, {
          laps: 3,
          skill: 0.86,
          care,
          names: Array.from({ length: 6 }, (_, i) => ({ name: '', team: i })),
          player: 5,
          seed: 3,
          mode: 'race',
        }),
        me = r.me!;
      r.autopilot = true;
      me.driver!.skill = 0.7;
      for (let i = 0; i < 60 * 80; i++) {
        r.tick();
        r.events.length = 0;
      }
      return r.order[0].prog - me.prog;
    };
    const waits = lead(0.9),
      races = lead(0);
    expect(races).toBeGreaterThan(300);
    expect(waits).toBeLessThan(races * 0.6);
  });
});

describe.each(Object.keys(TRACKS))('hills and time trial on %s', (id) => {
  const t = new Track(TRACKS[id].data, TRACKS[id].tune),
    solo = () =>
      new Race(t, {
        laps: 2,
        skill: 1,
        names: [{ name: 'me', team: 0, human: true }],
        player: 0,
        seed: 3,
        mode: 'time',
      });
  it('the car stays on the road surface for a whole lap and the lap counts', () => {
    const r = solo(),
      c = r.me!.car;
    r.autopilot = true;
    let far = 0,
      light = 0,
      hit = 0;
    for (let k = 0; k < 60 * 150 && r.me!.lap < 1; k++) {
      r.tick();
      far = Math.max(far, Math.abs(c.y - t.height(c.near.i, c.near.t, c.near.lat)));
      if (c.fz[0] + c.fz[1] + c.fz[2] + c.fz[3] < 790 * 9.81 * 0.4) light++;
      hit = Math.max(hit, c.hitV);
    }
    expect(far).toBeLessThan(0.35);
    expect(light).toBeLessThan(150);
    expect(hit).toBeLessThan(1);
    expect(r.me!.laps.length).toBe(1);
  });
  it('a flying lap starts on a straight: nobody drives into a wall before touching the wheel', () => {
    const r = solo(),
      c = r.me!.car;
    for (let k = 0; k < 150; k++) {
      Object.assign(r.ctl, { throttle: 1, brake: 0, steer: 0, drs: false });
      r.tick();
      expect(c.hitV).toBeLessThan(0.5);
      expect(c.wheelsOff).toBeLessThan(3);
    }
  });
});
it('grass and walls cost speed', () => {
  const grass = Object.create(monza) as Track;
  grass.surface = () => 3 as never;
  grass.height = () => 0;
  const c = new Car(grass),
    p = monza.point(200, 0);
  c.place(p, 85);
  go(c, { throttle: 1 }, 3);
  expect(c.kmh).toBeLessThan(285);
  const w = new Car(monza);
  w.place({ ...monza.point(400, 0), h: monza.point(400, 0).h + 0.26 }, 55);
  let hit = 0,
    k = 0;
  while (k++ < 240 && (!hit || w.hitV > 0)) {
    w.tick({ throttle: 0, brake: 0, steer: 0, drs: false });
    hit = Math.max(hit, w.hitV);
  }
  expect(hit).toBeGreaterThan(5);
  expect(w.kmh).toBeLessThan(150);
  expect(w.kmh).toBeGreaterThan(40);
});
