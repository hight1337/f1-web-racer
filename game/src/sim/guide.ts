import { steerFor } from './ai';
import { ARCADE, ARCADE_GRIP, Car } from './car';
import type { Line } from './line';
import { DS, type Track } from './track';
/** The advice painted on the road: what the player's own car can do on the racing line, and what to do with the pedals. */
const G = 9.81,
  TOP = 105;
/** strongest braking of the player's car at speed v, in g (measured) */
export const brakeG = (v: number) => 2.1 + 5.4e-4 * v * v;
/** slowing down with both pedals released, in g: air, tyres and engine */
export const liftG = (v: number) => 0.12 + 0.0025 * v + 9.4e-5 * v * v;
const pushG = (v: number) => Math.min(1.15, 89.3 / Math.max(v, 12) / 1) - 0.012 - 9.4e-5 * v * v;

/** speed each point would allow if it stood alone: curvature, crests, banking */
function limits(t: Track, l: Line, trust: ArrayLike<number> | null): Float64Array {
  const n = t.n,
    lim = new Float64Array(n),
    g = ARCADE_GRIP;
  for (let i = 0; i < n; i++) {
    let k = 0;
    for (let j = -4; j <= 4; j++) k += l.k[t.at(i + j)] * (5 - Math.abs(j));
    k /= 25;
    const crest = (t.slope[t.at(i + 8)] - t.slope[t.at(i - 8)]) / (16 * DS),
      bank = t.bank[i] * Math.sign(k),
      c = Math.abs(k) / G - 4.35e-4 * g - (1.62 * g * crest) / G;
    lim[i] = c <= 1e-6 ? TOP : Math.min(TOP, Math.sqrt(Math.max(0.3, 1.62 * g + bank) / c) * (trust ? trust[i] : 1));
  }
  return lim;
}
/** fastest speed at every point from which the car still makes everything that follows; brakes = share of full braking */
export function profile(t: Track, l: Line, trust: ArrayLike<number> | null = null, brakes = 0.8): Float64Array {
  const n = t.n,
    lim = limits(t, l, trust),
    v = lim.slice();
  for (let r = 0; r < 2; r++)
    for (let i = n - 1; i >= 0; i--) {
      const q = t.at(i + 1),
        s = v[q],
        u = Math.min(1, s / lim[q]) ** 2,
        a = (brakeG(s) * brakes * Math.sqrt(Math.max(0, 1 - u * u)) + t.slope[i]) * G;
      v[i] = Math.min(v[i], Math.sqrt(s * s + 2 * Math.max(0, a) * DS));
    }
  // out of a corner the rear tyres share their grip between turning and pushing
  for (let r = 0; r < 2; r++)
    for (let i = 0; i < n; i++) {
      const p = t.at(i - 1),
        s = v[p],
        u = Math.min(1, s / lim[p]) ** 2,
        a =
          Math.min(pushG(s), (1.62 + 4.35e-4 * s * s) * ARCADE_GRIP * 0.7 * Math.sqrt(Math.max(0, 1 - u * u)) + 0.06) -
          t.slope[p];
      v[i] = Math.min(v[i], Math.sqrt(Math.max(25, s * s + 2 * a * G * DS)));
    }
  return v;
}
/** the tightest point of every bend that limits speed at all */
export function corners(t: Track, l: Line): number[] {
  const lim = limits(t, l, null),
    out: number[] = [];
  for (let i = 0; i < t.n; i++) {
    let ok = lim[i] < 100;
    for (let d = 1; d <= 10 && ok; d++) if (lim[t.at(i - d)] <= lim[i] || lim[t.at(i + d)] < lim[i]) ok = false;
    if (ok) out.push(i);
  }
  return out;
}

/** A formula is not enough for linked corners, so the player's car drives every corner on its own and finds the real limit */
export function guideSpeeds(t: Track, l: Line): Float64Array {
  const n = t.n,
    trust = new Float64Array(n).fill(1),
    cs = corners(t, l),
    car = new Car(t);
  Object.assign(car.assist, ARCADE);
  car.grip = ARCADE_GRIP;
  if (!cs.length) return profile(t, l);
  const gap = (a: number, b: number) => t.at(b - a) || n;
  const holds = (i: number, from: number, to: number, v: Float64Array) => {
    const own = from;
    while (from < 170 && Math.abs(l.k[t.at(i - from)]) > 1 / 500) from++; // begin on a straight, not in the middle of a bend
    const a = t.at(i - from),
      p = t.point(a * DS, l.lat[a]),
      q = t.point(a * DS + DS, l.lat[t.at(a + 1)]);
    car.place({ x: p.x, z: p.z, h: Math.atan2(q.x - p.x, q.z - p.z) }, v[a]);
    for (let k = 0; k < 900; k++) {
      const j = car.near.i,
        done = t.at(j - a);
      if (done > from + to && done < n / 2) return true;
      const s = car.speed,
        vt = v[t.at(j + 1)],
        ahead = car.near.s + 4 + s * 0.22,
        f = ahead / DS,
        w = Math.floor(f),
        g = t.point(ahead, t.mix(l.lat, t.at(w), f - w)),
        m = car.worldV(),
        e = Math.atan2(g.x - car.x, g.z - car.z) - (s > 5 ? Math.atan2(m.x, m.z) : car.h);
      car.tick({
        throttle: s < vt ? 1 : 0,
        brake: s > vt + 0.3 ? Math.min(1, (s - vt) * 0.5) : 0,
        steer: steerFor(car, (2 * Math.sin(e)) / Math.hypot(g.x - car.x, g.z - car.z)),
        drs: false,
      });
      if (done >= from - own && done < n / 2 && Math.abs(car.near.lat - t.mix(l.lat, car.near.i, car.near.t)) > 1)
        return false;
    }
    return false;
  };
  for (let round = 0; round < 2; round++)
    cs.forEach((i, c) => {
      // each corner owns the road half way to its neighbours
      const back = Math.floor(gap(cs[(c + cs.length - 1) % cs.length], i) / 2),
        on = Math.floor(gap(i, cs[(c + 1) % cs.length]) / 2),
        set = (f: number) => {
          for (let d = -back; d < on; d++) trust[t.at(i + d)] = f;
        };
      let lo = 0.8,
        hi = 1.5;
      const next = gap(i, cs[(c + 1) % cs.length]),
        to = next < 60 ? next + 8 : 30; // a quick entry must not spoil the corner right after it
      for (let k = 0; k < 7; k++) {
        const f = (lo + hi) / 2;
        set(f);
        const safe = trust.map((q, j) => (t.at(j - i + back) < back + on ? q : q * 0.95)); // the neighbours keep their margin, else their limit is blamed on this corner
        if (holds(i, Math.min(60, back), to, profile(t, l, safe))) lo = f;
        else hi = f;
      }
      set(lo);
    });
  // people are not that exact: leave a little in hand, and more where the wheel has to be thrown from side to side
  for (let i = 0; i < n; i++) {
    let a = 0,
      b = 0;
    for (let d = -22; d <= 22; d++) {
      const k = l.k[t.at(i + d)];
      a = Math.max(a, k);
      b = Math.max(b, -k);
    }
    trust[i] *= 0.945 - 0.06 * Math.min(1, Math.min(a, b) * 110);
  }
  return profile(t, l, trust);
}

export const FREE = 0,
  LIFT = 1,
  BRAKE = 2;
/** What to do at each of the next points for a driver who is at point i now with speed v: full throttle, lift or brake.
 *  Drives the ideal pedals forward from the present speed, so the edge of the red part is the braking point. */
export function advise(t: Track, vs: Float64Array, i: number, v: number, out: Uint8Array) {
  const m = out.length;
  let u = v,
    red = -1;
  for (let j = 0; j < m; j++) {
    const q = t.at(i + j),
      lim = vs[q],
      next = vs[t.at(q + 1)];
    out[j] = FREE;
    if (u > lim * 1.012) {
      out[j] = u > lim * 1.035 ? BRAKE : LIFT;
      u = Math.sqrt(Math.max(9, u * u - 2 * (out[j] === BRAKE ? brakeG(u) * 0.9 : liftG(u)) * G * DS));
      continue;
    }
    const free = Math.sqrt(Math.max(9, u * u + 2 * (pushG(u) - t.slope[q]) * G * DS));
    if (free <= next) {
      u = free;
      continue;
    }
    const need = (u * u - next * next) / (2 * DS * G);
    out[j] = need > liftG(u) + 0.1 ? BRAKE : need > 0.1 ? LIFT : FREE;
    u = Math.min(free, next);
  }
  // one corner, one zone: close short gaps, drop specks, and warn a moment before the brakes
  for (let j = 0; j < m; j++)
    if (out[j] === BRAKE) {
      if (red >= 0 && j - red > 1 && j - red <= 8) out.fill(BRAKE, red + 1, j);
      red = j;
    }
  for (let j = 0; j < m;) {
    let e = j;
    while (e < m && out[e] === out[j]) e++;
    if (out[j] !== FREE && e - j < 3 && j > 0 && e < m && out[j - 1] === FREE && out[e] === FREE) out.fill(FREE, j, e);
    j = e;
  }
  for (let j = 1; j < m; j++)
    if (out[j] === BRAKE && out[j - 1] === FREE) {
      const w = Math.max(5, Math.round((v * 0.3) / DS));
      for (let k = Math.max(0, j - w); k < j; k++) if (out[k] === FREE) out[k] = LIFT;
    }
}
