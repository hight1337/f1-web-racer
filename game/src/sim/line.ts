import { cornerG } from './car';
import { DS, type Track } from './track';
/** Racing line and the speed it can carry. The line is relaxed from coarse to
 *  fine steps so that curvature changes evenly (Coulom's K1999 idea). */
type F64 = Float64Array<ArrayBuffer>;
export interface Line {
  lat: F64;
  k: F64;
  v: F64;
}
const G = 9.81;

export function racingLine(t: Track, grip = 1): Line {
  const n = t.n,
    lat = new Float64Array(n),
    X = new Float64Array(n),
    Z = new Float64Array(n),
    hi = new Float64Array(n),
    lo = new Float64Array(n);
  const put = (i: number) => {
    X[i] = t.x[i] + t.tz[i] * lat[i];
    Z[i] = t.z[i] - t.tx[i] * lat[i];
  };
  for (let i = 0; i < n; i++) {
    hi[i] = t.wl[i] - 1.05 + Math.min(0.55, t.kl[i] * 0.5);
    lo[i] = -(t.wr[i] - 1.05 + Math.min(0.55, t.kr[i] * 0.5));
    put(i);
  }
  const inv = (a: number, x: number, z: number, b: number) => {
    const x1 = X[b] - x,
      z1 = Z[b] - z,
      x2 = X[a] - x,
      z2 = Z[a] - z,
      x3 = X[b] - X[a],
      z3 = Z[b] - Z[a],
      d = Math.sqrt((x1 * x1 + z1 * z1) * (x2 * x2 + z2 * z2) * (x3 * x3 + z3 * z3));
    return d < 1e-9 ? 0 : (2 * (x1 * z2 - z1 * x2)) / d;
  };
  const dist = (a: number, b: number) => Math.hypot(X[a] - X[b], Z[a] - Z[b]);
  const adjust = (p: number, i: number, q: number, want: number) => {
    const old = lat[i],
      ux = t.tz[i],
      uz = -t.tx[i],
      dx = X[q] - X[p],
      dz = Z[q] - Z[p],
      den = dx * uz - dz * ux;
    if (Math.abs(den) < 1e-9) return;
    lat[i] = Math.max(lo[i] * 1.3, Math.min(hi[i] * 1.3, (dz * (t.x[i] - X[p]) - dx * (t.z[i] - Z[p])) / den));
    put(i);
    const e = 0.001,
      d = inv(p, X[i] + ux * e, Z[i] + uz * e, q) - inv(p, X[i], Z[i], q);
    if (Math.abs(d) < 1e-12) {
      lat[i] = old;
      put(i);
      return;
    }
    let v = lat[i] + (e / d) * (want - inv(p, X[i], Z[i], q));
    if (v > hi[i]) v = hi[i];
    if (v < lo[i]) v = lo[i];
    lat[i] = v;
    put(i);
  };
  for (let st = 64; st >= 1; st >>= 1) {
    const last = Math.floor((n - st) / st) * st;
    for (let it = Math.round(110 * Math.sqrt(st)); it > 0; it--) {
      let p = last,
        pp = p - st,
        q = st,
        qq = q + st;
      for (let i = 0; i <= n - st; i += st) {
        const r0 = inv(pp, X[p], Z[p], i),
          r1 = inv(i, X[q], Z[q], qq),
          a = dist(i, p),
          b = dist(i, q);
        adjust(p, i, q, (b * r0 + a * r1) / (a + b));
        pp = p;
        p = i;
        q = qq;
        qq = q + st;
        if (qq > n - st) qq = 0;
      }
    }
    if (st > 1) {
      const m = st >> 1;
      for (let i = 0; i <= last; i += st) {
        const e = i === last ? 0 : i + st,
          end = i === last ? n : e;
        for (let j = i + 1; j < end; j++) {
          const f = (j - i) / (end - i);
          lat[j] = lat[i] + (lat[e] - lat[i]) * f;
          lat[j] = Math.max(lo[j], Math.min(hi[j], lat[j]));
          put(j);
        }
      }
      void m;
    }
  }
  // curvature over a car length, then speeds: corner limit, braking backwards, traction forwards
  const k = new Float64Array(n),
    v = new Float64Array(n),
    ds = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = t.at(i - 3),
      b = t.at(i + 3);
    k[i] = -inv(a, X[i], Z[i], b);
    ds[i] = dist(i, t.at(i + 1));
  }
  const ks = k.map((_, i) => (k[t.at(i - 1)] + 2 * k[i] + k[t.at(i + 1)]) / 4);
  k.set(ks);
  for (let i = 0; i < n; i++) {
    const crest = (t.slope[t.at(i + 8)] - t.slope[t.at(i - 8)]) / (16 * DS),
      c = Math.abs(k[i]) / G - 4.35e-4 * grip - (1.62 * grip * crest) / G;
    v[i] = c <= 1e-6 ? 105 : Math.min(105, Math.sqrt((1.62 * grip) / c));
  }
  const spare = (i: number, s: number) => {
    const g = cornerG(s) * grip,
      u = (Math.abs(k[i]) * s * s) / G / g;
    return g * Math.sqrt(Math.max(0, 1 - u * u));
  };
  for (let r = 0; r < 2; r++)
    for (let i = n - 1; i >= 0; i--) {
      const q = t.at(i + 1),
        s = v[q],
        a = (spare(q, s) * 0.8 + 9.4e-5 * s * s + t.slope[i]) * G;
      v[i] = Math.min(v[i], Math.sqrt(s * s + 2 * a * ds[i]));
    }
  for (let r = 0; r < 2; r++)
    for (let i = 0; i < n; i++) {
      const p = t.at(i - 1),
        s = v[p],
        a =
          Math.min(spare(p, s) * 0.62 * G, (735e3 * 0.96) / 790 / Math.max(s, 12)) -
          9.4e-5 * s * s * G -
          0.12 -
          t.slope[p] * G;
      v[i] = Math.min(v[i], Math.sqrt(Math.max(9, s * s + 2 * a * ds[p])));
    }
  return { lat, k, v };
}
export function lapTime(t: Track, l: Line) {
  let s = 0;
  for (let i = 0; i < t.n; i++) s += DS / l.v[i];
  return s;
}
