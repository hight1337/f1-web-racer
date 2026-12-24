/**
 * Other people's cars. A packet says where a car was a moment ago and what its driver was doing with the wheel and pedals.
 * The same physics then carries it from that moment to now, so every car is shown where it really is and not in the past.
 * What the guess got wrong is not jumped over: the picture keeps its position and speed and eases into the corrected path.
 */
import type { Entry, Race } from '../sim/race';
import { SEND_EVERY } from './proto';

export const CAR_BYTES = 34,
  HEAD = 6;
const MAX_AGE = 30,
  JUMP = 9,
  SPRING = 7;
const cl = (v: number, m: number) => Math.max(-m, Math.min(m, Math.round(v)));

/** [1, sender, tick u32, cars...] */
export function pack(race: Race, from: number, cars: Entry[]): ArrayBuffer {
  const b = new ArrayBuffer(HEAD + cars.length * CAR_BYTES),
    v = new DataView(b);
  v.setUint8(0, 1);
  v.setUint8(1, from);
  v.setUint32(2, race.ticks);
  cars.forEach((e, k) => {
    const c = e.car,
      o = HEAD + k * CAR_BYTES,
      i = e === race.me && !e.done && !race.autopilot ? race.ctl : e.driver!.inp;
    v.setUint8(o, e.id);
    v.setUint8(o + 1, (i.drs && e.drsOn ? 1 : 0) | (e.ghost > 0 ? 2 : 0) | (c.gear << 4));
    v.setFloat32(o + 2, c.x);
    v.setFloat32(o + 6, c.z);
    v.setInt16(o + 10, cl(Math.atan2(Math.sin(c.h), Math.cos(c.h)) * 10000, 32767));
    v.setInt16(o + 12, cl(c.vx * 250, 32767));
    v.setInt16(o + 14, cl(c.vy * 250, 32767));
    v.setInt16(o + 16, cl(c.r * 4000, 32767));
    v.setInt16(o + 18, cl(c.steer * 40000, 32767));
    v.setInt16(o + 20, cl(c.want * 4000, 32767));
    v.setInt8(o + 22, cl(i.steer * 127, 127));
    v.setUint8(o + 23, cl(Math.max(0, i.throttle) * 255, 255));
    v.setUint8(o + 24, cl(Math.max(0, i.brake) * 255, 255));
    v.setUint8(o + 25, cl(c.thr * 255, 255));
    v.setUint8(o + 26, cl(c.brk * 255, 255));
    v.setUint8(o + 27, cl(c.tow * 255, 255));
    v.setFloat32(o + 28, e.prog);
    v.setUint16(o + 32, Math.min(65535, Math.round(c.rpm)));
  });
  return b;
}

/** returns the age in ticks of what was just applied, or -1 */
export function unpack(race: Race, data: ArrayBuffer, allowed: (e: Entry, from: number) => boolean): number {
  if (data.byteLength < HEAD || (data.byteLength - HEAD) % CAR_BYTES) return -1;
  const v = new DataView(data);
  if (v.getUint8(0) !== 1) return -1;
  const from = v.getUint8(1),
    age = race.ticks - v.getUint32(2);
  for (let o = HEAD; o < data.byteLength; o += CAR_BYTES) {
    const e = race.entries[v.getUint8(o)];
    if (!e || !e.remote || !allowed(e, from)) continue;
    const n = [2, 6, 28].map((k) => v.getFloat32(o + k));
    if (n.every(Number.isFinite)) apply(e, v, o, Math.max(0, Math.min(MAX_AGE, age)), race.track.length);
  }
  return age;
}

function apply(e: Entry, v: DataView, o: number, age: number, len: number) {
  const c = e.car,
    q = e.off,
    was = c.worldV(),
    x = c.x + q.x,
    z = c.z + q.z,
    h = c.h + q.h,
    vx = was.x + q.vx,
    vz = was.z + q.vz,
    vh = c.r + q.vh,
    body = [c.hv, c.pt, c.rl, c.dhv, c.dpt, c.drl, c.y],
    ang = [...c.ang],
    gy = [...c.gy],
    flags = v.getUint8(o + 1),
    before = c.vx;
  c.x = v.getFloat32(o + 2);
  c.z = v.getFloat32(o + 6);
  c.h = v.getInt16(o + 10) / 10000;
  c.vx = v.getInt16(o + 12) / 250;
  c.vy = v.getInt16(o + 14) / 250;
  c.r = v.getInt16(o + 16) / 4000;
  c.steer = v.getInt16(o + 18) / 40000;
  c.want = v.getInt16(o + 20) / 4000;
  e.inp = {
    steer: v.getInt8(o + 22) / 127,
    throttle: v.getUint8(o + 23) / 255,
    brake: v.getUint8(o + 24) / 255,
    drs: (flags & 1) > 0,
  };
  c.thr = v.getUint8(o + 25) / 255;
  c.brk = v.getUint8(o + 26) / 255;
  c.tow = v.getUint8(o + 27) / 255;
  c.gear = Math.max(1, Math.min(8, flags >> 4));
  c.rpm = v.getUint16(o + 32);
  if (flags & 2) e.ghost = Math.max(e.ghost, 0.3);
  else e.ghost = 0;
  for (let i = 0; i < 4; i++) c.w[i] = Math.max(0, c.w[i] + (c.vx - before) / 0.36);
  c.track.near(c.x, c.z, Math.hypot(c.x - x, c.z - z) > 60 ? -1 : c.near.i, c.near);
  const s = c.near.s;
  c.settle();
  for (let k = 0; k < age; k++) c.tick({ ...e.inp, hold: false });
  [c.hv, c.pt, c.rl, c.dhv, c.dpt, c.drl, c.y] = body;
  for (let i = 0; i < 4; i++) {
    c.ang[i] = ang[i];
    c.gy[i] = gy[i];
  }
  c.hitV = 0;
  // distance covered comes from the owner: laps can not drift apart
  let d = c.near.s - s;
  d -= len * Math.round(d / len);
  e.prog = v.getFloat32(o + 28) + d;
  e.lastS = c.near.s;
  e.age = 0;
  const now = c.worldV(),
    ex = x - c.x,
    ez = z - c.z;
  if (Math.hypot(ex, ez) > JUMP) {
    q.x = q.z = q.h = q.vx = q.vz = q.vh = 0;
    return;
  }
  q.x = ex;
  q.z = ez;
  q.h = Math.atan2(Math.sin(h - c.h), Math.cos(h - c.h));
  q.vx = vx - now.x;
  q.vz = vz - now.z;
  q.vh = vh - c.r;
}
/** once per tick: the picture eases onto the true path like a well damped spring */
export function settle(e: Entry, dt: number) {
  const q = e.off,
    a = SPRING * SPRING,
    b = 2 * SPRING;
  if (!e.remote && !q.x && !q.z && !q.h) return;
  q.vx += (-a * q.x - b * q.vx) * dt;
  q.vz += (-a * q.z - b * q.vz) * dt;
  q.vh += (-a * q.h - b * q.vh) * dt;
  q.x += q.vx * dt;
  q.z += q.vz * dt;
  q.h += q.vh * dt;
  if (Math.abs(q.x) + Math.abs(q.z) + Math.abs(q.h) < 1e-4 && !e.remote) q.x = q.z = q.h = q.vx = q.vz = q.vh = 0;
}
/** which of my cars go out this tick: mine every time, bots half as often and in turns */
export function due(race: Race, mine: Entry[]): Entry[] {
  if (race.ticks % SEND_EVERY) return [];
  const turn = (race.ticks / SEND_EVERY) & 1;
  return mine.filter((e) => e === race.me || (e.id & 1) === turn);
}
