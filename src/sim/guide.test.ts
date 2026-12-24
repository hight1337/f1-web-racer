import { describe, expect, it } from 'vitest';
import { TRACKS } from '../data/tracks';
import { steerFor } from './ai';
import { ARCADE, ARCADE_GRIP, Car } from './car';
import { advise, BRAKE, FREE, guideSpeeds, LIFT } from './guide';
import { racingLine } from './line';
import { Track } from './track';

describe.each(Object.keys(TRACKS))('painted line on %s', (id) => {
  const t = new Track(TRACKS[id].data, TRACKS[id].tune),
    l = racingLine(t),
    v = guideSpeeds(t, l),
    out = new Uint8Array(190);
  const start = () => {
    const c = new Car(t);
    Object.assign(c.assist, ARCADE);
    c.grip = ARCADE_GRIP;
    const p = t.point(0, l.lat[0]),
      q = t.point(2, l.lat[1]);
    c.place({ x: p.x, z: p.z, h: Math.atan2(q.x - p.x, q.z - p.z) }, 50);
    return c;
  };
  const wheel = (c: Car) => {
    const s = c.speed,
      a = (c.near.s + 4 + s * 0.24) / 2,
      w = Math.floor(a),
      p = t.point(a * 2, t.mix(l.lat, t.at(w), a - w)),
      m = c.worldV(),
      e = Math.atan2(p.x - c.x, p.z - c.z) - Math.atan2(m.x, m.z);
    return steerFor(c, (2 * Math.sin(e)) / Math.hypot(p.x - c.x, p.z - c.z));
  };

  it('a driver who only obeys the colours, a little late, stays on the road and is quick', () => {
    const c = start(),
      late: number[] = [];
    let ticks = 0,
      off = 0,
      far = 0,
      last = c.near.s;
    while (far < t.length && ticks < 60 * 160) {
      advise(t, v, c.near.i, c.speed, out);
      late.push(out[Math.round(c.speed * 0.03)]);
      const col = late[Math.max(0, late.length - 10)];
      c.tick({ steer: wheel(c), throttle: col === FREE ? 1 : 0, brake: col === BRAKE ? 1 : 0, drs: false });
      ticks++;
      if (c.wheelsOff === 4) off++;
      let d = c.near.s - last;
      d -= t.length * Math.round(d / t.length);
      far += d;
      last = c.near.s;
    }
    let ideal = 0;
    for (const s of v) ideal += 2 / s;
    expect(off).toBeLessThan(20);
    expect(ticks / 60).toBeLessThan(ideal * 1.08);
  });
  it('the braking point stays where it is while the car comes closer', () => {
    // hardest stop of the lap
    let at = 0,
      drop = 0;
    for (let i = 0; i < t.n; i++) {
      const d = v[i] - v[t.at(i + 50)];
      if (d > drop) {
        drop = d;
        at = i;
      }
    }
    const speed = v[at] - 3,
      spots: number[] = [];
    let from = 90;
    while (from > 45 && Math.min(...Array.from({ length: from }, (_, j) => v[t.at(at - j)])) < speed) from -= 5; // only the straight before it
    for (let back = from; back >= 20; back -= 5) {
      advise(t, v, t.at(at - back), Math.min(speed, v[t.at(at - back)] - 1), out);
      const j = out.indexOf(BRAKE);
      if (j >= 0) spots.push(j - back);
    }
    expect(spots.length).toBeGreaterThan(5);
    expect(Math.max(...spots.slice(-7)) - Math.min(...spots.slice(-7))).toBeLessThanOrEqual(8); // 16 m
    advise(t, v, t.at(at - 20), speed, out);
    const j = out.indexOf(BRAKE);
    expect(out[j - 1]).toBe(LIFT);
  });
});
