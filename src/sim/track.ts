/** Circuit geometry: everything the physics, the drivers and the scenery share.
 *  Coordinates: x/z ground plane, y up. Heading h points to (sin h, cos h).
 *  "Lateral" is metres from the centre line, positive to the LEFT. */
export interface TrackData {
  id: string;
  name: string;
  country: string;
  points: number[][];
}
export const enum Surf {
  Road,
  Kerb,
  Runoff,
  Grass,
  Gravel,
}
export interface Corner {
  start: number;
  apex: number;
  end: number;
  dir: 1 | -1;
  radius: number;
}
export interface TrackTune {
  /** [lap fraction, height] */ hills: [number, number][];
  /** corners whose escape road is tarmac instead of gravel, by order */ paved?: number[];
  drs: [number, number][];
}
export const DS = 2;
const TAU = Math.PI * 2;
export const wrapA = (a: number) => a - TAU * Math.round(a / TAU);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

type F64 = Float64Array<ArrayBuffer>;
function smooth(a: F64, sigma: number): F64 {
  const n = a.length,
    r = Math.ceil(sigma * 3),
    w: number[] = [];
  let s = 0;
  for (let k = -r; k <= r; k++) {
    const q = Math.exp(-0.5 * (k / sigma) ** 2);
    w.push(q);
    s += q;
  }
  const o = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let k = -r; k <= r; k++) v += w[k + r] * a[(i + k + n * 8) % n];
    o[i] = v / s;
  }
  return o;
}

export interface Near {
  i: number;
  t: number;
  lat: number;
  s: number;
}

export class Track {
  readonly n: number;
  readonly length: number;
  readonly x: F64;
  readonly z: F64;
  readonly y: F64;
  readonly tx: F64;
  readonly tz: F64;
  readonly k: F64;
  readonly slope: F64;
  readonly bank: F64;
  /** road edge distance, left and right */ readonly wl: F64;
  readonly wr: F64;
  /** kerb width outside each edge (0 = none) */ readonly kl: F64;
  readonly kr: F64;
  /** barrier distance from the centre line */ readonly bl: F64;
  readonly br: F64;
  /** what lies beyond the kerb: 0 grass, 1 gravel, 2 tarmac */ readonly gl: Uint8Array;
  readonly gr: Uint8Array;
  readonly corners: Corner[] = [];
  readonly drs: { from: number; to: number; detect: number }[];
  readonly minY: number;

  constructor(
    readonly data: TrackData,
    tune: TrackTune,
  ) {
    const P = data.points.map((p) => [p[0], -p[1], p[3], p[2]]),
      m = P.length; // z = -y keeps the real direction of travel
    // closed Catmull-Rom, then even spacing
    const dense: number[][] = [];
    for (let i = 0; i < m; i++)
      for (let s = 0; s < 10; s++) {
        const a = P[(i + m - 1) % m],
          b = P[i],
          c = P[(i + 1) % m],
          d = P[(i + 2) % m],
          t = s / 10;
        dense.push(
          b.map((_, j) =>
            j < 2
              ? 0.5 *
                (2 * b[j] +
                  (c[j] - a[j]) * t +
                  (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t +
                  (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3)
              : b[j] + (c[j] - b[j]) * t,
          ),
        );
      }
    const cum = [0];
    for (let i = 1; i <= dense.length; i++) {
      const a = dense[i - 1],
        b = dense[i % dense.length];
      cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const n = (this.n = Math.round(cum[dense.length] / DS)),
      A = () => new Float64Array(n);
    let x = A(),
      z = A(),
      wl = A(),
      wr = A();
    for (let i = 0, j = 0; i < n; i++) {
      const d = (i / n) * cum[dense.length];
      while (cum[j + 1] < d) j++;
      const f = (d - cum[j]) / (cum[j + 1] - cum[j]),
        a = dense[j],
        b = dense[(j + 1) % dense.length];
      x[i] = a[0] + (b[0] - a[0]) * f;
      z[i] = a[1] + (b[1] - a[1]) * f;
      wl[i] = a[2] + (b[2] - a[2]) * f;
      wr[i] = a[3] + (b[3] - a[3]) * f;
    }
    x = smooth(x, 2.9);
    z = smooth(z, 2.9);
    wl = smooth(wl, 6);
    wr = smooth(wr, 6);
    for (let i = 0; i < n; i++) {
      wl[i] = Math.max(5.6, wl[i] * 1.12);
      wr[i] = Math.max(5.6, wr[i] * 1.12);
    }
    this.x = x;
    this.z = z;
    this.wl = wl;
    this.wr = wr;
    this.length = n * DS;
    this.tx = A();
    this.tz = A();
    let k = A();
    for (let i = 0; i < n; i++) {
      const a = (i + n - 1) % n,
        b = (i + 1) % n,
        l = Math.hypot(x[b] - x[a], z[b] - z[a]);
      this.tx[i] = (x[b] - x[a]) / l;
      this.tz[i] = (z[b] - z[a]) / l;
    }
    for (let i = 0; i < n; i++) {
      const a = (i + n - 2) % n,
        b = (i + 2) % n;
      k[i] = wrapA(Math.atan2(this.tx[b], this.tz[b]) - Math.atan2(this.tx[a], this.tz[a])) / (4 * DS);
    }
    this.k = k = smooth(k, 2.5);
    // heights
    const H = tune.hills,
      hy = A();
    for (let i = 0; i < n; i++) {
      const f = i / n;
      let j = H.length - 1;
      for (let q = 0; q < H.length; q++) if (H[q][0] <= f) j = q;
      const a = H[j],
        b = H[(j + 1) % H.length],
        span = (b[0] - a[0] + 1) % 1 || 1,
        t = ((f - a[0] + 1) % 1) / span;
      hy[i] = a[1] + (b[1] - a[1]) * t * t * (3 - 2 * t);
    }
    this.y = smooth(hy, 22);
    this.slope = A();
    for (let i = 0; i < n; i++) this.slope[i] = (this.y[(i + 1) % n] - this.y[(i + n - 1) % n]) / (2 * DS);
    this.minY = Math.min(...this.y);
    this.bank = smooth(
      k.map((v) => clamp(v * 4.2, -0.055, 0.055)),
      9,
    ); // outside edge higher; crossfall in metres per metre
    // corners
    const at = (i: number) => ((i % n) + n) % n,
      TH = 1 / 230;
    let i0 = 0;
    while (Math.abs(k[i0]) > TH) i0++;
    for (let c = 0; c < n; c++) {
      let i = at(i0 + c);
      if (Math.abs(k[i]) <= TH) continue;
      const dir = Math.sign(k[i]) as 1 | -1,
        start = i0 + c;
      let e = start,
        ap = start;
      while (Math.sign(k[at(e)]) === dir && Math.abs(k[at(e)]) > TH) {
        if (Math.abs(k[at(e)]) > Math.abs(k[at(ap)])) ap = e;
        e++;
      }
      if ((e - start) * DS > 14)
        this.corners.push({ start: at(start), apex: at(ap), end: at(e), dir, radius: 1 / Math.abs(k[at(ap)]) });
      c = e - i0;
    }
    this.corners.sort((a, b) => a.apex - b.apex);
    // kerbs, escape areas, barriers
    let kl = A(),
      kr = A(),
      ol = A(),
      or = A();
    this.gl = new Uint8Array(n);
    this.gr = new Uint8Array(n);
    const span = (a: number, b: number) => (b - a + n) % n;
    this.corners.forEach((c, ci) => {
      const inn = c.dir > 0 ? kl : kr,
        out = c.dir > 0 ? kr : kl,
        len = span(c.start, c.end),
        sharp = clamp((1 / c.radius - 0.004) / 0.012, 0, 1);
      for (let j = -4; j <= len + 4; j++)
        inn[at(c.start + j)] = Math.max(inn[at(c.start + j)], c.radius < 170 ? 1.25 : 0.9);
      const ex = Math.round(((16 + 22 * sharp) / DS) * 1.4);
      for (let j = Math.round(len * 0.6); j <= len + ex; j++)
        out[at(c.start + j)] = Math.max(out[at(c.start + j)], 1.5);
      for (let j = -Math.round(18 / DS); j < 5; j++) out[at(c.start + j)] = Math.max(out[at(c.start + j)], 0.9);
      const oo = c.dir > 0 ? or : ol,
        og = c.dir > 0 ? this.gr : this.gl,
        w = 8 + 24 * clamp((230 - c.radius) / 170, 0, 1),
        kind = tune.paved?.includes(ci) ? 2 : 1;
      for (let j = -Math.round(20 / DS); j <= len + Math.round(55 / DS); j++) {
        const q = at(c.start + j);
        oo[q] = Math.max(oo[q], w);
        og[q] = kind;
      }
    });
    // tarmac apron along the pit straight
    for (let j = -88; j < 60; j++) {
      const q = at(j);
      if (!this.gl[q]) this.gl[q] = 2;
      if (!this.gr[q]) this.gr[q] = 2;
    }
    this.kl = smooth(kl, 2).map((v) => (v < 0.35 ? 0 : v));
    this.kr = smooth(kr, 2).map((v) => (v < 0.35 ? 0 : v));
    let bl = smooth(ol, 12),
      br = smooth(or, 12);
    for (let i = 0; i < n; i++) {
      bl[i] += wl[i] + 6.5;
      br[i] += wr[i] + 6.5;
    }
    // stay clear of other parts of the lap and of the centre of tight bends
    const near = 60;
    for (let i = 0; i < n; i++) {
      if (k[i] > 0) bl[i] = Math.min(bl[i], Math.max(wl[i] + 2.2, 0.72 / k[i]));
      else br[i] = Math.min(br[i], Math.max(wr[i] + 2.2, -0.72 / k[i]));
      for (let j = 0; j < n; j += 3) {
        const g = Math.min(span(i, j), span(j, i));
        if (g < near) continue;
        const dx = x[j] - x[i],
          dz = z[j] - z[i],
          d2 = dx * dx + dz * dz;
        if (d2 > 8100) continue;
        const lat = dx * this.tz[i] - dz * this.tx[i],
          lim = Math.sqrt(d2) / 2 - 0.4;
        if (lat > 0) bl[i] = Math.min(bl[i], Math.max(wl[i] + 1.6, lim));
        else br[i] = Math.min(br[i], Math.max(wr[i] + 1.6, lim));
      }
    }
    const ease = (b: F64, w: F64) => {
      const lo = b.map((_, i) => {
        let v = 1e9;
        for (let q = -9; q <= 9; q++) v = Math.min(v, b[at(i + q)]);
        return v;
      });
      return smooth(lo, 5).map((v, i) => Math.max(v, w[i] + 1.5));
    };
    this.bl = ease(bl, wl);
    this.br = ease(br, wr);
    this.drs = tune.drs.map(([a, b]) => ({
      from: Math.round(a * n),
      to: Math.round(b * n),
      detect: at(Math.round(a * n) - Math.round(140 / DS)),
    }));
  }
  at(i: number) {
    return ((i % this.n) + this.n) % this.n;
  }
  /** project a point onto the centre line; hint = last sample index, -1 searches everywhere */
  near(px: number, pz: number, hint: number, out: Near): Near {
    const { n, x, z, tx, tz } = this;
    let b = 0,
      bd = 1e18;
    if (hint < 0) {
      for (let i = 0; i < n; i++) {
        const d = (x[i] - px) ** 2 + (z[i] - pz) ** 2;
        if (d < bd) {
          bd = d;
          b = i;
        }
      }
    } else {
      b = hint;
      bd = (x[b] - px) ** 2 + (z[b] - pz) ** 2;
      for (let dir = -1; dir <= 1; dir += 2)
        for (let j = 1; j < 60; j++) {
          const q = this.at(hint + j * dir),
            d = (x[q] - px) ** 2 + (z[q] - pz) ** 2;
          if (d < bd) {
            bd = d;
            b = q;
          } else if (j > 4) break;
        }
    }
    let al = (px - x[b]) * tx[b] + (pz - z[b]) * tz[b];
    let i = b;
    if (al < 0) {
      i = this.at(b - 1);
    }
    const j = this.at(i + 1);
    al = clamp(
      ((px - x[i]) * (x[j] - x[i]) + (pz - z[i]) * (z[j] - z[i])) / ((x[j] - x[i]) ** 2 + (z[j] - z[i]) ** 2),
      0,
      1,
    );
    const cx = x[i] + (x[j] - x[i]) * al,
      cz = z[i] + (z[j] - z[i]) * al,
      ux = tx[i] + (tx[j] - tx[i]) * al,
      uz = tz[i] + (tz[j] - tz[i]) * al,
      l = Math.hypot(ux, uz);
    out.i = i;
    out.t = al;
    out.s = (i + al) * DS;
    out.lat = ((px - cx) * uz - (pz - cz) * ux) / l;
    return out;
  }
  mix(a: F64, i: number, t: number) {
    return a[i] + (a[i + 1 === this.n ? 0 : i + 1] - a[i]) * t;
  }
  surface(i: number, t: number, lat: number): Surf {
    const L = lat > 0,
      a = Math.abs(lat),
      w = this.mix(L ? this.wl : this.wr, i, t);
    if (a <= w) return Surf.Road;
    const kw = this.mix(L ? this.kl : this.kr, i, t);
    if (a <= w + kw) return Surf.Kerb;
    const g = (L ? this.gl : this.gr)[i];
    if (g === 2) return Surf.Runoff;
    if (a < w + Math.max(kw, 0.5) + 1.6) return g ? Surf.Runoff : Surf.Grass;
    return g ? Surf.Gravel : Surf.Grass;
  }
  /** ground height, including crossfall and the raised kerbs */
  height(i: number, t: number, lat: number): number {
    const L = lat > 0,
      a = Math.abs(lat),
      w = this.mix(L ? this.wl : this.wr, i, t),
      kw = this.mix(L ? this.kl : this.kr, i, t),
      over = a - w;
    let h = this.mix(this.y, i, t) - this.mix(this.bank, i, t) * clamp(lat, -w - 4, w + 4);
    if (over > 0) {
      if (kw > 0 && over < kw) {
        const q = over / kw;
        h += 0.055 * Math.sin(Math.min(1, q * 1.25) * Math.PI * 0.5) * (q > 0.92 ? (1 - q) / 0.08 : 1);
      }
      if (over > kw) h -= Math.min(0.25, (over - kw) * 0.018);
    }
    return h;
  }
  /** world position of a point given by distance and lateral offset */
  point(s: number, lat: number) {
    const q = (((s / DS) % this.n) + this.n) % this.n,
      i = Math.floor(q),
      t = q - i,
      j = this.at(i + 1),
      tx = this.mix(this.tx, i, t),
      tz = this.mix(this.tz, i, t),
      l = Math.hypot(tx, tz);
    return {
      x: this.x[i] + (this.x[j] - this.x[i]) * t + (tz / l) * lat,
      z: this.z[i] + (this.z[j] - this.z[i]) * t - (tx / l) * lat,
      h: Math.atan2(tx, tz),
      y: this.height(i, t, lat),
      i,
      t,
    };
  }
  /** start boxes: two staggered columns behind the line */
  grid(p: number) {
    const s = -8 - p * 8,
      side = p % 2 ? -1 : 1;
    return { ...this.point(s, side * 2.7), s: this.length + s };
  }
}
