import type { Side, Site } from './site';
import { DS } from '../../sim/track';
import { clamp, ribbon } from './kit';
import { groundMaterial } from './surface';

/** the tarmac between the white lines */
export function buildRoad(site: Site) {
  const { track: tr, line, group: g, n, at, pt, ground: T } = site;
  const rub = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const brake = clamp((line.v[at(i - 4)] - line.v[at(i + 4)]) / 6, 0, 1);
    rub[i] = 0.3 + 0.45 * Math.min(1, Math.abs(line.k[i]) * 55) + 0.45 * brake;
  }
  const rs = rub.map((_, i) => {
      let v = 0;
      for (let j = -10; j <= 10; j++) v += rub[at(i + j)];
      return v / 21;
    }),
    RC = 9;
  const road = groundMaterial(
    T,
    `
    float s = vRoad.x, lat = vRoad.y, wl = vEdge.x, wr = vEdge.y, ln = vEdge.z, rb = vEdge.w; vec3 c; vec2 nn; tarmacAt(P, 0.0, c, nn); vec2 q = vec2(lat, s);
    vec3 mA = mac(vec2(lat / 9.0, s / 130.0)), mB = mac(vec2(lat / 2.3, s / 260.0)); float e = min(wl - lat, lat + wr);
    // resurfaced lengths: each has its own shade and a sealed joint
    float cell = floor(s / 61.0), h = fract(sin(cell * 91.7) * 4375.5), h2 = fract(sin(cell * 37.1) * 9375.5), fs = fract(s / 61.0) * 61.0; c *= 0.90 + 0.22 * h; float joint = smoothstep(0.09, 0.02, abs(fs - 0.3 + (mA.r - 0.5) * 0.12));
    float pw = step(0.62, h2), pc = (h - 0.5) * 8.0, inP = pw * step(abs(lat - pc), 1.5) * step(8.0, fs) * step(fs, 14.0 + h * 26.0); c *= 1.0 - 0.24 * inP;
    float pe = pw * step(8.0, fs + 0.1) * step(fs, 14.1 + h * 26.0) * smoothstep(0.08, 0.02, abs(abs(lat - pc) - 1.5 + (mA.g - 0.5) * 0.06)); joint = max(joint, pe);
    // paving joints along the road and cracks between lanes
    float seam = min(abs(lat - 0.15), min(abs(lat - 4.1), abs(lat + 3.9))) + (mac(vec2(s / 31.0, 0.3)).r - 0.5) * 0.10; float sm = smoothstep(0.035, 0.008, seam) * smoothstep(0.35, 0.55, mac(vec2(s / 190.0, 0.7)).g); joint = max(joint, sm);
    float cr = abs(mac(P / 7.3).g - 0.5), cm = smoothstep(0.55, 0.72, mac(P / 83.0 + 0.6).b); joint = max(joint, smoothstep(0.010, 0.002, cr) * cm * 0.8);
    c = mix(c, vec3(0.016), joint * 0.75); nn *= 1.0 - 0.7 * joint;
    // rubber on the racing line, with single skid marks
    float d = lat - ln, r1 = exp(-d * d / 3.2) * rb, tr1 = smoothstep(0.42, 0.75, mB.g) * exp(-d * d / 9.0) * rb; float wheel = exp(-pow(abs(abs(d) - 0.82) / 0.22, 2.0)); float skid = smoothstep(0.62, 0.70, mac(vec2(0.13, s / 77.0)).r) * wheel;
    float rr = clamp(r1 * 0.62 + tr1 * 0.4 + skid * rb * 0.35, 0.0, 0.88); c = mix(c, vec3(0.020, 0.019, 0.019), rr); nn *= 1.0 - 0.55 * rr; gR = 1.0 - 0.22 * rr; nn *= 1.0 - joint * 0.9;
    // dust and marbles off line, dirt washed in from the verge
    float du = smoothstep(2.6, 5.5, abs(d)) * (0.35 + 0.9 * mA.b); c = mix(c, c * 1.12 + vec3(0.022, 0.019, 0.013), du * 0.6); c = mix(c, vec3(0.13, 0.11, 0.075), smoothstep(0.55, 0.0, e) * (0.25 + 0.6 * mac(vec2(s / 9.0, 0.1)).r) * 0.55);
    float fw = fwidth(lat) * 0.7 + 0.004, wear = 0.62 + 0.38 * smoothstep(0.25, 0.5, mac(P / 3.1).r + 0.25 * mac(P / 0.9).g); float wl1 = smoothstep(0.10 - fw, 0.10 + fw, e) * (1.0 - smoothstep(0.26 - fw, 0.26 + fw, e)); float paint = wl1;
    float sb = s - lapLength; // grid boxes and the line
    if (sb > -96.0 && sb < 0.0){ float p = floor((-sb - 4.6) / 8.0); if (p >= 0.0 && p < 10.0){ float fr = -sb - 4.6 - p * 8.0, sd = mod(p, 2.0) < 0.5 ? 2.7 : -2.7, x = abs(lat - sd); paint = max(paint, max(step(x, 1.45) * step(fr, 0.16), step(abs(x - 1.37), 0.08) * step(fr, 1.5))); } }
    float ck = min(s, abs(sb)); if (ck < 0.62){ float k2 = mod(floor(lat / 0.62) + step(0.0, sb + 0.001), 2.0); c = mix(c, vec3(0.03), 0.7 * wear); paint = max(paint, k2); }
    c = mix(c, vec3(0.62, 0.62, 0.60) * (1.0 - 0.45 * rr), paint * wear * 0.92); nn *= 1.0 - 0.6 * paint; gR *= 1.0 - 0.3 * paint; gc = c; gN = nn;`,
    'varying vec2 vRoad; varying vec4 vEdge; uniform float lapLength;',
    'attribute vec2 aRoad; attribute vec4 aEdge;',
    0.9,
    { lapLength: { value: tr.length } },
  );
  ribbon(
    tr,
    RC,
    [
      ['aRoad', 2],
      ['aEdge', 4],
    ],
    (i, c) => {
      const q = at(i),
        f = c / (RC - 1),
        lat = -tr.wr[q] + (tr.wl[q] + tr.wr[q]) * f,
        p = pt(q, lat);
      return { ...p, a: [i * DS, lat, tr.wl[q], tr.wr[q], line.lat[q], rs[q]] };
    },
    road,
    g,
  );
}

/** red and white kerbs inside and outside the corners */
export function buildKerbs(site: Site) {
  const { track: tr, group: g, at, side, pt, ground: T } = site;
  const kerb = groundMaterial(
    T,
    `float s = vK.x, x = vK.y; vec3 c; vec2 nn; tarmacAt(P, 1.0, c, nn); vec3 m1 = mac(P / 2.3), m2 = mac(P / 29.0); float f = fract(s / 3.0), fw = fwidth(s) / 3.0 + 0.002; float red = smoothstep(0.0, fw, f) - smoothstep(0.5, 0.5 + fw, f);
    vec3 pc = mix(vec3(0.60, 0.59, 0.56), vec3(0.46, 0.022, 0.018), red); float wear = smoothstep(0.30, 0.62, m1.r * 0.6 + m1.g * 0.5) * 0.5 + 0.5; c = mix(c * 0.8, pc * mix(0.75, 1.1, m1.b), wear); float g1 = sin(s * 12.5); nn = nn * 0.5; c *= 0.90 + 0.10 * g1; c *= mix(0.62, 1.0, smoothstep(0.0, 0.22, x)) * mix(0.72, 1.05, m2.g); c = mix(c, vec3(0.03), smoothstep(0.55, 0.8, mac(vec2(x / 3.0, s / 60.0)).g) * 0.6); gc = c; gN = nn; gR = 0.75;`,
    'varying vec2 vK;',
    'attribute vec2 aK;',
    0.85,
  );
  const KP = [0, 0.12, 0.4, 0.8, 0.93, 1];
  for (const L of [true, false]) {
    const o = side(L);
    ribbon(
      tr,
      KP.length,
      [['aK', 2]],
      (i, c) => {
        const q = at(i),
          kw = Math.max(0.001, o.k[q]),
          lat = o.s * (o.w[q] + kw * KP[c]),
          p = pt(q, lat);
        return { ...p, y: p.y + (c && c < 5 ? 0.004 : 0), a: [i * DS, KP[c]] };
      },
      kerb,
      g,
      (i) => o.k[at(i)] < 0.05 && o.k[at(i + 1)] < 0.05,
    );
  }
}

/** the ground from the kerbs to the barriers, blended between grass, gravel and tarmac */
export function buildVerges(site: Site) {
  const { track: tr, group: g, n, at, side, pt, ground: T } = site;
  const wts = (o: Side) => {
    const gv = new Float64Array(n),
      tm = new Float64Array(n);
    for (let i = 0; i < n; i++)
      for (let j = -5; j <= 5; j++) {
        const v = o.g[at(i + j)];
        if (v === 1) gv[i] += 1 / 11;
        if (v === 2) tm[i] += 1 / 11;
      }
    return { gv, tm };
  };
  const verge = groundMaterial(
    T,
    `float x = vX.x, b = vX.y; vec3 c, c2; vec2 nn, n2; grassAt(P, c, nn); float e = (mac(P / 5.0).r - 0.5) * 0.9; float past = smoothstep(b - 1.3, b - 0.7, x + e);
    float gw = smoothstep(0.35, 0.65, vX.z + e * 0.25) * smoothstep(1.3, 1.9, x + e * 0.5) * (1.0 - past), tw = max(smoothstep(0.42, 0.58, vX.w) * (1.0 - smoothstep(b - 1.0, b - 0.9, x)), (1.0 - smoothstep(1.3, 1.7, x + e * 0.4)) * smoothstep(0.35, 0.65, vX.z));
    if (gw > 0.0){ gravelAt(P, c2, n2); c = mix(c, c2, gw); nn = mix(nn, n2, gw); } if (tw > 0.0){ tarmacAt(P, 0.8, c2, n2); c = mix(c, c2, tw); nn = mix(nn, n2, tw); }
    c *= mix(0.70, 1.0, smoothstep(0.0, 0.5, x)); c *= mix(1.0, 0.62, exp(-abs(x - b) * 1.6) * 0.8); gc = c; gN = nn; gR = mix(1.0, 0.95, tw);`,
    'varying vec4 vX;',
    'attribute vec4 aX;',
    0.96,
  );
  const VP = [0, 0.06, 0.16, 0.34, 0.56, 0.8, 1];
  for (const L of [true, false]) {
    const o = side(L),
      w = wts(o),
      ex = new Float64Array(n),
      nr = { i: 0, t: 0, lat: 0, s: 0 };
    for (let i = 0; i < n; i++) {
      let e = 9;
      const k = tr.k[i] * o.s;
      if (k > 0) e = Math.min(e, Math.max(0.6, 0.86 / k - o.b[i]));
      const p = pt(i, o.s * (o.b[i] + e));
      tr.near(p.x, p.z, -1, nr);
      const gap = Math.min((nr.i - i + n) % n, (i - nr.i + n) % n);
      if (gap > 30 && Math.abs(nr.lat) < (nr.lat > 0 ? tr.bl : tr.br)[nr.i] + 9) e = 0.5;
      ex[i] = e;
    }
    const exs = ex.map((_, i) => {
      let v = 9;
      for (let j = -6; j <= 6; j++) v = Math.min(v, ex[at(i + j)]);
      return v;
    });
    ex.set(exs);
    ribbon(
      tr,
      VP.length + 2,
      [['aX', 4]],
      (i, c) => {
        const q = at(i),
          a = o.w[q] + o.k[q],
          x = c < VP.length ? a + (o.b[q] - a) * VP[c] : o.b[q] + (c === VP.length ? ex[q] : ex[q] + 0.4),
          p = pt(q, o.s * x);
        return { ...p, y: p.y - (c > VP.length ? 1.8 : 0), a: [x - a, o.b[q] - a, w.gv[q], w.tm[q]] };
      },
      verge,
      g,
    );
  }
}
