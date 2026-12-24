import { describe, expect, it } from 'vitest';
import { TRACKS } from '../data/tracks';
import { Race } from '../sim/race';
import { Track } from '../sim/track';
import { CAR_BYTES, HEAD, due, pack, settle, unpack } from './sync';
import { cleanName, isCode, newCode } from './proto';

const T = new Track(TRACKS.monza.data, TRACKS.monza.tune);
const names = Array.from({ length: 6 }, (_, i) => ({ name: `D${i}`, team: i, human: i < 2 }));
const make = (player: number) => new Race(T, { laps: 3, skill: 0.95, names, player, seed: 7, mode: 'race' });

/** computer A drives everything but car 1, computer B drives car 1; returns how B sees A's cars */
function play(seconds: number, delay: (n: number) => number) {
  const A = make(0),
    B = make(1);
  A.autopilot = B.autopilot = true;
  A.entries[1].remote = true;
  for (const e of B.entries) if (e.id !== 1) e.remote = true;
  const toA: { at: number; d: ArrayBuffer }[] = [],
    toB: typeof toA = [],
    errors: number[] = [],
    shake: number[] = [];
  let p1: number[] = [],
    p2: number[] = [];
  for (let n = 0; n < seconds * 60; n++) {
    for (const [r, q] of [
      [A, toA],
      [B, toB],
    ] as const)
      while (q.length && q[0].at <= n) unpack(r, q.shift()!.d, () => true);
    for (const r of [A, B]) {
      r.tick();
      r.events.length = 0;
      for (const e of r.entries) settle(e, 1 / 60);
    }
    for (const [r, q] of [
      [A, toB],
      [B, toA],
    ] as const) {
      const d = due(
        r,
        r.entries.filter((e) => !e.remote),
      );
      if (d.length) q.push({ at: Math.max(q.at(-1)?.at ?? 0, n + delay(n)), d: pack(r, 1, d) });
    }
    const s = B.entries[0],
      t = A.entries[0],
      x = s.car.x + s.off.x,
      z = s.car.z + s.off.z;
    if (n > 480) {
      errors.push(Math.hypot(x - t.car.x, z - t.car.z));
      shake.push(Math.hypot(x - 2 * p1[0] + p2[0], z - 2 * p1[1] + p2[1]) * 3600);
    }
    p2 = p1;
    p1 = [x, z];
  }
  const at = (a: number[], p: number) => a.sort((x, y) => x - y)[Math.floor(a.length * p)];
  return { A, B, typical: at(errors, 0.5), worst: at(errors, 0.99), shake: at(shake, 0.99) };
}

describe('other players on screen', () => {
  it('sit where they really are at an ordinary ping', () => {
    const r = play(40, (n) => 5 + (n % 3));
    expect(r.typical).toBeLessThan(0.3);
    expect(r.worst).toBeLessThan(1.5);
    expect(r.shake).toBeLessThan(200);
  });
  it('stay smooth when the connection stalls now and then', () => {
    const r = play(40, (n) => (n % 240 < 15 ? 22 - (n % 240) : 5));
    expect(r.typical).toBeLessThan(0.4);
    expect(r.shake).toBeLessThan(250);
  });
  it('keep racing on the road when their packets stop', () => {
    const { B } = play(20, () => 5),
      e = B.entries[0];
    for (let n = 0; n < 600; n++) {
      B.tick();
      B.events.length = 0;
    }
    expect(e.car.kmh).toBeGreaterThan(40);
    expect(Math.abs(e.car.near.lat)).toBeLessThan(12);
  });
  it('end up in the same order on both computers', () => {
    const { A, B } = play(45, () => 6);
    expect(B.order.map((e) => e.id)).toEqual(A.order.map((e) => e.id));
  });
});

describe('packets', () => {
  it("are refused when they are broken or drive somebody else's car", () => {
    const A = make(0),
      B = make(1);
    for (const e of B.entries) e.remote = e.id !== 1;
    const good = pack(A, 1, [A.entries[0]]);
    expect(good.byteLength).toBe(HEAD + CAR_BYTES);
    expect(unpack(B, new ArrayBuffer(3), () => true)).toBe(-1);
    expect(unpack(B, good.slice(0, 20), () => true)).toBe(-1);
    const was = B.entries[0].car.x;
    A.entries[0].car.x += 5;
    unpack(B, pack(A, 1, [A.entries[0]]), () => false);
    expect(B.entries[0].car.x).toBe(was);
    A.entries[1].car.x += 5;
    const mine = B.entries[1].car.x;
    unpack(B, pack(A, 1, [A.entries[1]]), () => true);
    expect(B.entries[1].car.x).toBe(mine);
    A.entries[0].car.x = NaN;
    unpack(B, pack(A, 1, [A.entries[0]]), () => true);
    expect(Number.isFinite(B.entries[0].car.x)).toBe(true);
  });
  it('room codes and names are safe', () => {
    for (let i = 0; i < 50; i++) expect(isCode(newCode())).toBe(true);
    expect(isCode('../AB')).toBe(false);
    expect(cleanName('<img src=x>')).not.toMatch(/[<>]/);
  });
});

describe('a driver who leaves', () => {
  it('still gets the finish when they had already crossed the line', () => {
    const race = make(0),
      e = race.entries[1];
    e.remote = true;
    e.lap = race.cfg.laps;
    e.lapStart = 200;
    race.setRemote(e, false);
    expect(e.done).toBe(200);
    expect(race.events.some((v) => v.t === 'finish' && v.e === e)).toBe(true);
  });
  it('goes on racing under the computer otherwise', () => {
    const race = make(0),
      e = race.entries[1];
    e.remote = true;
    race.setRemote(e, false);
    expect(e.done).toBe(0);
  });
});
