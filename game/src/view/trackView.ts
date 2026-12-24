import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { glb, tex } from './assets';
import { HAZE, SUN, SUN_COLOR } from './sky';
import type { TrackDef } from '../data/tracks';
import { DS, type Track } from '../sim/track';
import type { Line } from '../sim/line';

export const FOG = 0.00075;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v), ss = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), V = new THREE.Vector3(), S1 = new THREE.Vector3();
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** smooth value noise, about -1..1 */
function noise(x: number, z: number) {
  const h = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); }, i = Math.floor(x), j = Math.floor(z), f = x - i, g = z - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g);
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) * 2 + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v * 2 - 1;
}
/** light on flat cards: same sun and sky as the lit materials get */
const CARD_LIGHT = /* glsl */`vec3 lit(vec3 a, float sunny){ return a * (vec3(${(SUN_COLOR.r * 7.5 / Math.PI).toFixed(3)}, ${(SUN_COLOR.g * 7.5 / Math.PI).toFixed(3)}, ${(SUN_COLOR.b * 7.5 / Math.PI).toFixed(3)}) * sunny + vec3(0.42, 0.52, 0.66)); }
  vec3 haze(vec3 c, float d){ float f = 1.0 - exp(-d * d * ${(FOG * FOG).toExponential(4)}); return mix(c, vec3(${HAZE.r.toFixed(3)}, ${HAZE.g.toFixed(3)}, ${HAZE.b.toFixed(3)}), f); }`;
/** textures laid over the world, not over the mesh: several patterns mixed so no tile repeats visibly */
const GROUND_FN = /* glsl */`
  uniform sampler2D tAsp, tAspN, tGra, tGraN, tGrv, tGrvN, tMac; varying vec3 vW; varying vec3 vNw;
  vec3 mac(vec2 p){ return texture2D(tMac, p).rgb; }
  vec3 two(sampler2D t, vec2 p, float s, float m){ vec3 a = texture2D(t, p / s).rgb, b = texture2D(t, vec2(p.y, -p.x) / (s * 3.7) + 0.31).rgb; return mix(a, b, m); }
  vec2 nrm(sampler2D t, vec2 p, float s){ return texture2D(t, p / s).xy * 2.0 - 1.0; }
  void grassAt(vec2 p, out vec3 c, out vec2 n){
    vec3 m1 = mac(p / 23.0), m2 = mac(p / 137.0 + 0.4), m3 = mac(p / 611.0); c = two(tGra, p, 2.0, 0.35 + 0.3 * m1.r);
    c *= mix(0.62, 1.45, m1.g) * mix(0.72, 1.3, m2.r); c = mix(c, c * vec3(1.55, 1.22, 0.62), smoothstep(0.45, 0.8, m2.g * 0.6 + m1.b * 0.4) * 0.75); c = mix(c, vec3(0.10, 0.075, 0.045), smoothstep(0.66, 0.85, m1.b * 0.7 + m2.b * 0.4) * 0.55); c *= mix(0.8, 1.18, m3.r); n = nrm(tGraN, p, 2.0) * 1.3; }
  void gravelAt(vec2 p, out vec3 c, out vec2 n){ vec3 m1 = mac(p / 11.0), m2 = mac(p / 71.0); c = two(tGrv, p, 1.6, 0.3) * mix(0.72, 1.28, m1.r) * mix(0.85, 1.12, m2.g); c = mix(c, c * vec3(0.72, 0.68, 0.62), smoothstep(0.55, 0.75, m2.r) * 0.6);
    float w = sin(dot(p, vec2(0.8, 0.6)) * 3.1 + m1.g * 9.0); n = nrm(tGrvN, p, 1.6) * 1.5 + vec2(0.8, 0.6) * w * 0.10; c *= 1.0 + w * 0.05; }
  void tarmacAt(vec2 p, float old, out vec3 c, out vec2 n){ vec3 m1 = mac(p / 17.0), m2 = mac(p / 93.0 + 0.2); c = two(tAsp, p, 1.2, 0.3) * mix(vec3(1.18), vec3(1.65, 1.62, 1.55), old); c *= mix(0.74, 1.22, m1.r) * mix(0.8, 1.16, m2.g); n = nrm(tAspN, p, 1.2) * 0.9; }
`;
interface Tx { [k: string]: { value: THREE.Texture } }
function groundMaterial(t: Tx, body: string, vary = '', attr = '', rough = 0.92, lineU: Record<string, THREE.IUniform> = {}) {
  const m = new THREE.MeshStandardMaterial({ roughness: rough, metalness: 0, envMapIntensity: 0.8 }); const key = body.length + vary + rough;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, t, lineU);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nvarying vec3 vW; varying vec3 vNw; ${attr} ${vary}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n vW = position; vNw = normal; ${attr.match(/attribute \w+ (\w+)/g)?.map((a) => { const n = a.split(' ')[2]; return `${n.replace('a', 'v')} = ${n};`; }).join(' ') ?? ''}`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${GROUND_FN} ${vary} vec2 gN; float gR;`)
      .replace('#include <map_fragment>', `vec3 gc = vec3(0.2); gN = vec2(0.0); gR = 1.0; vec2 P = vW.xz; { ${body} } diffuseColor.rgb = gc;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(roughness * gR, 0.05, 1.0);')
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(normalize(vNw + vec3(gN.x, 0.0, -gN.y) * 0.75), 0.0)).xyz);');
  }; m.customProgramCacheKey = () => 'ground' + key; return m;
}

type Fill = (i: number, col: number) => { x: number; y: number; z: number; a: number[] };
/** strip following the lap, cut into pieces so that only the visible ones are drawn */
function ribbon(tr: Track, cols: number, names: [string, number][], fill: Fill, mat: THREE.Material, out: THREE.Group, skip?: (i: number) => boolean, shadow = false) {
  const CH = 60, total = names.reduce((s, n) => s + n[1], 0);
  for (let c0 = 0; c0 < tr.n; c0 += CH) {
    const len = Math.min(CH, tr.n - c0), pos: number[] = [], at: number[][] = names.map(() => []), idx: number[] = []; let any = false;
    for (let j = 0; j <= len; j++) for (let c = 0; c < cols; c++) { const v = fill(c0 + j, c); pos.push(v.x, v.y, v.z); let q = 0; names.forEach(([, k], ni) => { for (let e = 0; e < k; e++) at[ni].push(v.a[q++]); }); void total; }
    for (let j = 0; j < len; j++) { if (skip?.(c0 + j)) continue; any = true; for (let c = 0; c < cols - 1; c++) { const a = j * cols + c, b = a + cols; idx.push(a, a + 1, b, b, a + 1, b + 1); } }
    if (!any) continue; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); names.forEach(([n, k], ni) => g.setAttribute(n, new THREE.Float32BufferAttribute(at[ni], k)));
    g.setIndex(idx); g.computeVertexNormals(); const nr = g.attributes.normal as THREE.BufferAttribute; let up = 0; for (let q = 0; q < nr.count; q++) up += nr.getY(q); if (up < 0) { for (let q = 0; q < idx.length; q += 3) { const t = idx[q]; idx[q] = idx[q + 1]; idx[q + 1] = t; } g.setIndex(idx); g.computeVertexNormals(); }
    // seams between pieces: normals from the surface itself
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.castShadow = shadow; m.matrixAutoUpdate = false; out.add(m);
  }
}
/** many copies of a model, grouped by area for culling */
export class Copies {
  private cells = new Map<string, THREE.Matrix4[]>();
  add(m: THREE.Matrix4, cell = 170) { const k = `${Math.floor(m.elements[12] / cell)},${Math.floor(m.elements[14] / cell)}`; let a = this.cells.get(k); if (!a) this.cells.set(k, (a = [])); a.push(m.clone()); }
  build(geo: THREE.BufferGeometry, mat: THREE.Material, out: THREE.Object3D, cast = true) { const r: THREE.InstancedMesh[] = []; for (const a of this.cells.values()) { const im = new THREE.InstancedMesh(geo, mat, a.length); a.forEach((m, i) => im.setMatrixAt(i, m)); im.castShadow = cast; im.receiveShadow = true; im.computeBoundingSphere(); im.matrixAutoUpdate = false; out.add(im); r.push(im); } return r; }
}
const place = (x: number, y: number, z: number, ry: number, sx = 1, sy = sx, sz = sx) => M4.compose(V.set(x, y, z), Q.setFromAxisAngle(UP, ry), S1.set(sx, sy, sz)).clone();

export interface TrackView { group: THREE.Group; ground: (x: number, z: number) => number; update(cam: THREE.Vector3, time: number, cheer: number): void; setLights(n: number, green: boolean): void }

export async function buildTrack(tr: Track, line: Line, def: TrackDef, quality: 0 | 1 | 2): Promise<TrackView> {
  const R = rng(tr.n * 7 + 3), g = new THREE.Group(), A = { repeat: true, aniso: 12 };
  const [asp, aspN, gra, graN, grv, grvN, mac, ps, psN, pb, pbN, small, big, trees, leaves, farT, crowdT, fenceT, adsT, signT] = await Promise.all([tex('tex/asphalt.webp', { ...A, srgb: true }), tex('tex/asphalt_n.webp', A), tex('tex/grass.webp', { ...A, srgb: true }), tex('tex/grass_n.webp', A), tex('tex/gravel.webp', { ...A, srgb: true }), tex('tex/gravel_n.webp', A), tex('tex/macro.webp', A),
    tex('tex/props_small.webp', { srgb: true }), tex('tex/props_small_n.webp'), tex('tex/props_big.webp', { srgb: true }), tex('tex/props_big_n.webp'), glb('models/props_small.glb'), glb('models/props_big.glb'), glb('models/trees.glb'), tex('tex/leaves.webp', { srgb: true }), tex('tex/far_trees.webp', { srgb: true }), tex('tex/crowd.webp', { srgb: true, repeat: true }), tex('tex/fence.webp', { srgb: true, repeat: true }), tex('tex/ads.webp', { srgb: true }), tex('tex/signs.webp', { srgb: true })]);
  const T: Tx = { tAsp: { value: asp }, tAspN: { value: aspN }, tGra: { value: gra }, tGraN: { value: graN }, tGrv: { value: grv }, tGrvN: { value: grvN }, tMac: { value: mac } };
  const n = tr.n, len = tr.length, at = (i: number) => tr.at(i), side = (l: boolean) => (l ? { w: tr.wl, k: tr.kl, b: tr.bl, g: tr.gl, s: 1 } : { w: tr.wr, k: tr.kr, b: tr.br, g: tr.gr, s: -1 });
  const pt = (i: number, lat: number) => { const q = at(i); return { x: tr.x[q] + tr.tz[q] * lat, y: tr.height(q, 0, lat), z: tr.z[q] - tr.tx[q] * lat }; };

  // ------------------------------------------------------------ road
  const rub = new Float64Array(n); for (let i = 0; i < n; i++) { const brake = clamp((line.v[at(i - 4)] - line.v[at(i + 4)]) / 6, 0, 1); rub[i] = 0.30 + 0.45 * Math.min(1, Math.abs(line.k[i]) * 55) + 0.45 * brake; }
  const rs = rub.map((_, i) => { let v = 0; for (let j = -10; j <= 10; j++) v += rub[at(i + j)]; return v / 21; }), RC = 9;
  const road = groundMaterial(T, `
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
    float sb = s - vLen; // grid boxes and the line
    if (sb > -96.0 && sb < 0.0){ float p = floor((-sb - 4.6) / 8.0); if (p >= 0.0 && p < 10.0){ float fr = -sb - 4.6 - p * 8.0, sd = mod(p, 2.0) < 0.5 ? 2.7 : -2.7, x = abs(lat - sd); paint = max(paint, max(step(x, 1.45) * step(fr, 0.16), step(abs(x - 1.37), 0.08) * step(fr, 1.5))); } }
    float ck = min(s, abs(sb)); if (ck < 0.62){ float k2 = mod(floor(lat / 0.62) + step(0.0, sb + 0.001), 2.0); c = mix(c, vec3(0.03), 0.7 * wear); paint = max(paint, k2); }
    c = mix(c, vec3(0.62, 0.62, 0.60) * (1.0 - 0.45 * rr), paint * wear * 0.92); nn *= 1.0 - 0.6 * paint; gR *= 1.0 - 0.3 * paint; gc = c; gN = nn;`.replace('vLen', `${len.toFixed(1)}`),
    'varying vec2 vRoad; varying vec4 vEdge;', 'attribute vec2 aRoad; attribute vec4 aEdge;', 0.9);
  ribbon(tr, RC, [['aRoad', 2], ['aEdge', 4]], (i, c) => { const q = at(i), f = c / (RC - 1), lat = -tr.wr[q] + (tr.wl[q] + tr.wr[q]) * f, p = pt(q, lat); return { ...p, a: [i * DS, lat, tr.wl[q], tr.wr[q], line.lat[q], rs[q]] }; }, road, g);

  // ------------------------------------------------------------ kerbs
  const kerb = groundMaterial(T, `float s = vK.x, x = vK.y; vec3 c; vec2 nn; tarmacAt(P, 1.0, c, nn); vec3 m1 = mac(P / 2.3), m2 = mac(P / 29.0); float f = fract(s / 3.0), fw = fwidth(s) / 3.0 + 0.002; float red = smoothstep(0.0, fw, f) - smoothstep(0.5, 0.5 + fw, f);
    vec3 pc = mix(vec3(0.60, 0.59, 0.56), vec3(0.46, 0.022, 0.018), red); float wear = smoothstep(0.30, 0.62, m1.r * 0.6 + m1.g * 0.5) * 0.5 + 0.5; c = mix(c * 0.8, pc * mix(0.75, 1.1, m1.b), wear); float g1 = sin(s * 12.5); nn = nn * 0.5; c *= 0.90 + 0.10 * g1; c *= mix(0.62, 1.0, smoothstep(0.0, 0.22, x)) * mix(0.72, 1.05, m2.g); c = mix(c, vec3(0.03), smoothstep(0.55, 0.8, mac(vec2(x / 3.0, s / 60.0)).g) * 0.6); gc = c; gN = nn; gR = 0.75;`,
    'varying vec2 vK;', 'attribute vec2 aK;', 0.85);
  const KP = [0, 0.12, 0.4, 0.8, 0.93, 1];
  for (const L of [true, false]) { const o = side(L); ribbon(tr, KP.length, [['aK', 2]], (i, c) => { const q = at(i), kw = Math.max(0.001, o.k[q]), lat = o.s * (o.w[q] + kw * KP[c]), p = pt(q, lat); return { ...p, y: p.y + (c && c < 5 ? 0.004 : 0), a: [i * DS, KP[c]] }; }, kerb, g, (i) => o.k[at(i)] < 0.05 && o.k[at(i + 1)] < 0.05); }

  // ------------------------------------------------------------ verges, blended between grass, gravel and tarmac
  const wts = (o: ReturnType<typeof side>) => { const gv = new Float64Array(n), tm = new Float64Array(n); for (let i = 0; i < n; i++) for (let j = -5; j <= 5; j++) { const v = o.g[at(i + j)]; if (v === 1) gv[i] += 1 / 11; if (v === 2) tm[i] += 1 / 11; } return { gv, tm }; };
  const verge = groundMaterial(T, `float x = vX.x, b = vX.y; vec3 c, c2; vec2 nn, n2; grassAt(P, c, nn); float e = (mac(P / 5.0).r - 0.5) * 0.9; float past = smoothstep(b - 1.3, b - 0.7, x + e);
    float gw = smoothstep(0.35, 0.65, vX.z + e * 0.25) * smoothstep(1.3, 1.9, x + e * 0.5) * (1.0 - past), tw = max(smoothstep(0.42, 0.58, vX.w) * (1.0 - smoothstep(b - 1.0, b - 0.9, x)), (1.0 - smoothstep(1.3, 1.7, x + e * 0.4)) * smoothstep(0.35, 0.65, vX.z));
    if (gw > 0.0){ gravelAt(P, c2, n2); c = mix(c, c2, gw); nn = mix(nn, n2, gw); } if (tw > 0.0){ tarmacAt(P, 0.8, c2, n2); c = mix(c, c2, tw); nn = mix(nn, n2, tw); }
    c *= mix(0.70, 1.0, smoothstep(0.0, 0.5, x)); c *= mix(1.0, 0.62, exp(-abs(x - b) * 1.6) * 0.8); gc = c; gN = nn; gR = mix(1.0, 0.95, tw);`,
    'varying vec4 vX;', 'attribute vec4 aX;', 0.96);
  const ext: Record<string, Float64Array> = {}, VP = [0, 0.06, 0.16, 0.34, 0.56, 0.8, 1];
  for (const L of [true, false]) {
    const o = side(L), w = wts(o), ex = (ext[L ? 'l' : 'r'] = new Float64Array(n)), nr = { i: 0, t: 0, lat: 0, s: 0 };
    for (let i = 0; i < n; i++) { let e = 9; const k = tr.k[i] * o.s; if (k > 0) e = Math.min(e, Math.max(0.6, 0.86 / k - o.b[i])); const p = pt(i, o.s * (o.b[i] + e)); tr.near(p.x, p.z, -1, nr); const gap = Math.min((nr.i - i + n) % n, (i - nr.i + n) % n); if (gap > 30 && Math.abs(nr.lat) < (nr.lat > 0 ? tr.bl : tr.br)[nr.i] + 9) e = 0.5; ex[i] = e; }
    const exs = ex.map((_, i) => { let v = 9; for (let j = -6; j <= 6; j++) v = Math.min(v, ex[at(i + j)]); return v; }); ex.set(exs);
    ribbon(tr, VP.length + 2, [['aX', 4]], (i, c) => { const q = at(i), a = o.w[q] + o.k[q], x = c < VP.length ? a + (o.b[q] - a) * VP[c] : o.b[q] + (c === VP.length ? ex[q] : ex[q] + 0.4), p = pt(q, o.s * x); return { ...p, y: p.y - (c > VP.length ? 1.8 : 0), a: [x - a, o.b[q] - a, w.gv[q], w.tm[q]] }; }, verge, g);
  }

  // ------------------------------------------------------------ land around the circuit
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < n; i++) { x0 = Math.min(x0, tr.x[i]); x1 = Math.max(x1, tr.x[i]); z0 = Math.min(z0, tr.z[i]); z1 = Math.max(z1, tr.z[i]); }
  const axis = (a: number, b: number) => { const r: number[] = []; for (let v = a - 260; v <= b + 260; v += 10) r.push(v); let st = 14, lo = r[0], hi = r[r.length - 1]; while (hi < b + 4200) { hi += st; lo -= st; st *= 1.32; r.push(hi); r.unshift(lo); } return r; };
  const ax = axis(x0, x1), az = axis(z0, z1), nx = ax.length, nz = az.length, H = new Float32Array(nx * nz), D = new Float32Array(nx * nz), coarse: number[] = []; for (let i = 0; i < n; i += 6) coarse.push(i);
  const hills = (x: number, z: number, d: number) => (noise(x / 170, z / 170) * 3 + noise(x / 60 + 9, z / 60) * 1.1) * ss(12, 130, d) + (noise(x / 720 + 3, z / 720) * 0.5 + 0.55) * 95 * ss(350, 1900, d);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = ax[i], z = az[j]; let sw = 0, sy = 0, b = 0, bd = 1e18; for (const q of coarse) { const d = (tr.x[q] - x) ** 2 + (tr.z[q] - z) ** 2; if (d < bd) { bd = d; b = q; } const w = 1 / (d * d + 1); sw += w; sy += w * tr.y[q]; }
    for (let q = b - 5; q <= b + 5; q++) { const k = at(q), d = (tr.x[k] - x) ** 2 + (tr.z[k] - z) ** 2; if (d < bd) { bd = d; b = k; } }
    const lat = (x - tr.x[b]) * tr.tz[b] - (z - tr.z[b]) * tr.tx[b], bar = lat > 0 ? tr.bl[b] : tr.br[b], dist = Math.sqrt(bd), over = dist - bar, edge = tr.height(b, 0, Math.sign(lat) * bar); let h = sy / sw; h += (edge - h) * Math.exp(-Math.max(0, over) / 25);
    H[j * nx + i] = over < 0.5 ? edge - 1.7 : h + hills(x, z, over) - 0.10; D[j * nx + i] = over;
  }
  const find = (a: number[], v: number) => { let l = 0, h = a.length - 2; while (l < h) { const m = (l + h + 1) >> 1; if (a[m] <= v) l = m; else h = m - 1; } return l; };
  const grid = (F: Float32Array, x: number, z: number) => { const i = find(ax, x), j = find(az, z), u = clamp((x - ax[i]) / (ax[i + 1] - ax[i]), 0, 1), v = clamp((z - az[j]) / (az[j + 1] - az[j]), 0, 1), q = j * nx + i; return (F[q] * (1 - u) + F[q + 1] * u) * (1 - v) + (F[q + nx] * (1 - u) + F[q + nx + 1] * u) * v; };
  const ground = (x: number, z: number) => grid(H, x, z);
  { const pos = new Float32Array(nx * nz * 3), far = new Float32Array(nx * nz), idx: number[] = []; for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const q = j * nx + i; pos.set([ax[i], H[q], az[j]], q * 3); far[q] = D[q]; if (i < nx - 1 && j < nz - 1) idx.push(q, q + nx, q + 1, q + 1, q + nx, q + nx + 1); }
    const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.BufferAttribute(pos, 3)); b.setAttribute('aFar', new THREE.BufferAttribute(far, 1)); b.setIndex(idx); b.computeVertexNormals();
    const m = new THREE.Mesh(b, groundMaterial(T, `vec3 c; vec2 nn; grassAt(P, c, nn); float f = smoothstep(150.0, 420.0, vFar); vec3 m1 = mac(P / 900.0), m2 = mac(P / 160.0); vec3 wood = vec3(0.030, 0.048, 0.017) * mix(0.55, 1.5, m2.r), field = mix(vec3(0.15, 0.17, 0.05), vec3(0.075, 0.11, 0.03), m1.g) * mix(0.8, 1.2, m2.g); vec3 fc = mix(field, wood, smoothstep(0.42, 0.56, m1.r * 0.7 + m2.b * 0.3)); c = mix(c, fc, f); gc = c; gN = nn * (1.0 - f) + (m2.rg - 0.5) * f * 1.4;`, 'varying float vFar;', 'attribute float aFar;', 0.97)); m.receiveShadow = true; g.add(m); }

  // ------------------------------------------------------------ models
  const propMat = (c: THREE.Texture, nm: THREE.Texture, env = 0.9) => { const m = new THREE.MeshStandardMaterial({ map: c, normalMap: nm, roughnessMap: nm, roughness: 1, metalness: 0.04, envMapIntensity: env, side: THREE.DoubleSide }); m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('texelRoughness.g', 'texelRoughness.b').replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * texture2D(roughnessMap, vRoughnessMapUv).b;').replace('#include <normal_fragment_maps>', 'vec2 nxy = (texture2D(normalMap, vNormalMapUv).xy * 2.0 - 1.0) * 1.3; normal = normalize(tbn * vec3(nxy, sqrt(max(0.05, 1.0 - dot(nxy, nxy)))));'); }; m.customProgramCacheKey = () => 'prop'; return m; };
  const mS = propMat(ps, psN), mB = propMat(pb, pbN), geo = (n: string) => (small.get(n) ?? big.get(n))!.geometry, used: [number, number, number][] = [];
  const sets: Record<string, Copies> = {}, put = (name: string, m: THREE.Matrix4, cell?: number) => (sets[name] ??= new Copies()).add(m, cell);
  /** a spot beside the track; facing 0 looks at the road */
  const spot = (i: number, L: boolean, off: number, turn = 0) => { const o = side(L), q = at(i), p = pt(q, o.s * (o.b[q] + off)), ry = Math.atan2(-tr.tz[q] * o.s, tr.tx[q] * o.s) + turn; return { x: p.x, z: p.z, y: off > 7 ? ground(p.x, p.z) : p.y, ry, q }; };
  const near = { i: 0, t: 0, lat: 0, s: 0 }, free = (x: number, z: number, r: number) => { tr.near(x, z, -1, near); const b = (near.lat > 0 ? tr.bl : tr.br)[near.i]; if (Math.abs(near.lat) < b + r) return false; return used.every(([a, c, q]) => (a - x) ** 2 + (c - z) ** 2 > (q + r) ** 2); };
  const ads: THREE.Matrix4[] = [], adRow: number[] = [], PL = def.pit ?? -1, inPit = (i: number) => { const q = at(i + 160); return q < 330; };
  const corner = new Uint8Array(n * 2); tr.corners.forEach((c) => { if (c.radius > 130) return; const L = c.dir < 0, len = ((c.end - c.start) + n) % n; for (let j = -4; j < Math.min(34, len + 14); j++) corner[at(c.start + Math.round(len * 0.25) + j) * 2 + (L ? 0 : 1)] = 1; });
  const fencePts: { p: THREE.Vector3; u: number }[][] = [];
  for (const L of [true, false]) {
    const o = side(L), pts: { x: number; y: number; z: number; d: number; i: number }[] = []; let d = 0; for (let i = 0; i <= n; i++) { const p = pt(i, o.s * o.b[at(i)]), l = pts[pts.length - 1]; if (l) d += Math.hypot(p.x - l.x, p.z - l.z); pts.push({ ...p, d, i: at(i) }); }
    const cnt = Math.round(d / 4), st = d / cnt; let j = 0; const get = (v: number) => { while (j > 0 && pts[j].d > v) j--; while (j < pts.length - 2 && pts[j + 1].d < v) j++; const a = pts[j], b = pts[j + 1], t = (v - a.d) / Math.max(1e-6, b.d - a.d); return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, i: a.i }; }; let run: { p: THREE.Vector3; u: number }[] | null = null;
    for (let c = 0; c < cnt; c++) {
      const a = get(c * st), b = get((c + 1) * st), q = a.i, x = (a.x + b.x) / 2, z = (a.z + b.z) / 2, y = (a.y + b.y) / 2, dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz); if (l < 0.4) continue;
      let ry = Math.atan2(-dz, dx); const ix = -tr.tz[q] * o.s, iz = tr.tx[q] * o.s; if (Math.sin(ry) * ix + Math.cos(ry) * iz < 0) ry += Math.PI;                 // front looks at the road
      const pit = inPit(q), tyre = corner[q * 2 + (L ? 0 : 1)], tilt = Math.atan2(b.y - a.y, l) * (Math.cos(ry) * dx - Math.sin(ry) * dz > 0 ? 1 : -1), m = place(x, y - 0.04, z, ry, l / 4 * 1.004, 1, 1).multiply(new THREE.Matrix4().makeRotationZ(tilt)); const wall = pit || Math.floor(q / 90) % 4 === 1; put(wall ? 'wall' : 'armco', m, 130);
      if (tyre) { const k = 0.62; put('tyrewall', place(x + Math.sin(ry) * k, y - 0.03, z + Math.cos(ry) * k, ry, l / 4, 1, 1), 100); }
      const wantFence = pit || tyre || Math.floor(q / 75) % 3 === 0; if (wantFence) { put('fence_post', place(x - Math.sin(ry) * 0.35, y, z - Math.cos(ry) * 0.35, ry, l / 4, 1, 1), 130); if (!run) { run = []; fencePts.push(run); } const f = (e: typeof a) => new THREE.Vector3(e.x - Math.sin(ry) * 0.24, e.y, e.z - Math.cos(ry) * 0.24); if (!run.length) run.push({ p: f(a), u: c * st }); run.push({ p: f(b), u: (c + 1) * st }); } else run = null;
      if (c % 2 === 0 && !tyre && l > 3.5 && (Math.floor(q / 130) % 2 === 0 || pit)) { const am = place(x + Math.sin(ry) * (wall ? 0.13 : 0.10), y + (wall ? 0.70 : 0.60), z + Math.cos(ry) * (wall ? 0.13 : 0.10), ry, l * 1.85, wall ? 0.60 : 0.86, 1).multiply(new THREE.Matrix4().makeRotationZ(tilt)); ads.push(am); adRow.push(Math.floor(q / 26 + (L ? 3 : 0)) % 8); }
    }
  }
  // pit building against the main straight, the big stand opposite
  const pitL = PL > 0, mods = 15; for (let k = 0; k < mods; k++) { const i = Math.round((-150 + k * 12) / DS), a = spot(i, pitL, 7.2); put('pit', place(a.x, a.y - 0.05, a.z, a.ry, 1.003, 1, 1), 400); used.push([a.x, a.z, 20]); }
  { const a = spot(Math.round(46 / DS), pitL, 13); put('tower', place(a.x, a.y - 0.3, a.z, a.ry)); used.push([a.x, a.z, 10]); }
  const rows: THREE.Matrix4[] = [], stand = (i: number, L: boolean, off: number) => { const a = spot(i, L, off), fx = a.x - Math.sin(a.ry) * 7, fz = a.z - Math.cos(a.ry) * 7; if (!free(fx, fz, 1)) return false; put('stand', place(a.x, a.y - 0.25, a.z, a.ry, 1.002, 1, 1), 300); rows.push(place(a.x, a.y - 0.25, a.z, a.ry)); return true; };
  const standAt = (i0: number, count: number, L: boolean, off: number) => { const done: [number, number, number][] = []; for (let k = 0; k < count; k++) { const i = i0 + Math.round((k * 12) / DS); if (stand(i, L, off)) { const a = spot(i, L, off); done.push([a.x - Math.sin(a.ry) * 7, a.z - Math.cos(a.ry) * 7, 11]); } } used.push(...done); };
  standAt(Math.round(-170 / DS), 22, !pitL, 5.5); const sharp = tr.corners.filter((c) => c.radius < 110).sort((a, b) => a.radius - b.radius).slice(0, 7); for (const c of sharp) standAt(c.start - Math.round(95 / DS), 6, c.dir < 0, 6);
  // gantry over the line, adverts, boards, posts
  const lampGeo = new THREE.SphereGeometry(0.17, 14, 8), lamps: THREE.MeshBasicMaterial[] = []; const gw = Math.max(tr.bl[0], tr.br[0]) + 1.6; { const h = Math.atan2(tr.tx[0], tr.tz[0]), k = gw / 11.5, y = tr.y[0], cen = pt(0, 0), gm = place(cen.x, y, cen.z, h + Math.PI, k, 1, 1); put('gantry', gm); const grp = new THREE.Group(); grp.applyMatrix4(gm); for (let j = 0; j < 5; j++) for (let r = 0; r < 2; r++) { const m = (lamps[j] ??= new THREE.MeshBasicMaterial({ color: 0x140404 })), o = new THREE.Mesh(lampGeo, m); o.position.set((-2.6 + j * 1.3), 6.95 - r * 0.52, 0.76); o.scale.set(1 / k, 1, 0.4); grp.add(o); } g.add(grp); const b = place(cen.x - Math.sin(h) * 0.62, y + 8.0, cen.z - Math.cos(h) * 0.62, h + Math.PI, 9, 1.12, 1); ads.push(b); adRow.push(1); }
  const boards: { m: THREE.Matrix4; c: number }[] = []; for (const c of tr.corners) {
    // braking boards count back from where the drivers brake
    let br = -1; for (let j = 0; j < 130; j++) { const q = at(c.start - j); if (line.v[q] > line.v[at(q + 1)] + 0.05) br = q; else if (br >= 0) break; } const turn = at(c.start + 4); if (c.radius > 110 || line.v[at(c.start - 60)] < 55) continue;
    [150, 100, 50].forEach((d, k) => { const L = c.dir < 0, o = side(L), q = at(turn - Math.round(d / DS)), lat = o.s * Math.min(o.b[q] - 1.2, o.w[q] + 4.2), p = pt(q, lat), ry = Math.atan2(-tr.tx[q], -tr.tz[q]), m = place(p.x, p.y - 0.1, p.z, ry, 1, 0.82, 1); put('sign', m); boards.push({ m: m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 2.35, 0.1)), c: k }); });
  }
  tr.drs.forEach((z) => { const q = z.from, o = side(true), p = pt(q, o.b[q] - 1.2), m = place(p.x, p.y - 0.1, p.z, Math.atan2(-tr.tx[q], -tr.tz[q]), 1, 0.82, 1); put('sign', m); boards.push({ m: m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 2.35, 0.1)), c: 3 }); });
  for (let i = 100; i < n - 100; i += 130) { const L = i % 260 === 100, a = spot(i, L, 2.4); if (free(a.x, a.z, 0.5)) { put('marshal', place(a.x, a.y - 0.1, a.z, a.ry)); used.push([a.x, a.z, 3]); } const b = spot(i + 60, !L, 0.55); put('lightpanel', place(b.x, b.y, b.z, Math.atan2(-tr.tx[b.q], -tr.tz[b.q]))); }
  tr.corners.forEach((c, k) => { const a = spot(c.apex, c.dir < 0, 9, 0); if (k % 2 === 0 && free(a.x, a.z, 3)) { put('camtower', place(a.x, a.y - 0.2, a.z, a.ry)); used.push([a.x, a.z, 4]); } if (k % 3 === 1) { const b = spot(c.end + 30, c.dir < 0, 14); if (free(b.x, b.z, 6)) { put('screen', place(b.x, b.y - 0.2, b.z, b.ry)); used.push([b.x, b.z, 8]); ads.push(place(b.x + Math.sin(b.ry) * 0.5, b.y + 6.1, b.z + Math.cos(b.ry) * 0.5, b.ry, 9.8, 5.4, 1)); adRow.push(k % 8); } } });
  for (const f of def.bridges ?? [0.3, 0.6]) { const q = Math.round(f * n), p = pt(q, 0), h = Math.atan2(tr.tx[q], tr.tz[q]), k = Math.max(1, (Math.max(tr.bl[q], tr.br[q]) + 1.4) / 14.3); if (k > 1.5) continue; put('bridge', place(p.x, tr.y[q], p.z, h + Math.PI, k, 1, 1)); for (const r of [0, 1]) { ads.push(place(p.x - Math.sin(h) * 1.36 * (r ? -1 : 1), tr.y[q] + 8.3, p.z - Math.cos(h) * 1.36 * (r ? -1 : 1), h + (r ? 0 : Math.PI), 16, 1.9, 1)); adRow.push((q + 5) % 8); } for (const L of [true, false]) { const a = spot(q, L, 3); used.push([a.x, a.z, 5]); } }
  for (let k = 0; k < 26; k++) { const a = spot(Math.round((-150 + (k % 13) * 13) / DS), pitL, 30 + (k > 12 ? 14 : 0), k % 3 ? 0 : Math.PI / 2); if (free(a.x, a.z, 4)) { put(R() < 0.6 ? 'truck' : 'tent', place(a.x, a.y - 0.1, a.z, a.ry)); used.push([a.x, a.z, 7]); } }
  for (const k in sets) sets[k].build(geo(k), small.has(k) ? mS : mB, g, k !== 'fence_post' && k !== 'sausage');

  // ------------------------------------------------------------ catch fence, adverts, boards, spectators
  { const pos: number[] = [], uv: number[] = [], idx: number[] = [], prof = [[0, 1.0], [0, 3.0], [0.62, 3.74]]; for (const run of fencePts) { const b = pos.length / 3; run.forEach(({ p, u }, k) => { const a = run[Math.max(0, k - 1)].p, c = run[Math.min(run.length - 1, k + 1)].p; V.subVectors(c, a).setY(0).normalize(); tr.near(p.x, p.z, -1, near); const s = near.lat > 0 ? -1 : 1; prof.forEach(([o, h], q) => { pos.push(p.x + tr.tz[near.i] * o * s, p.y + h, p.z - tr.tx[near.i] * o * s); uv.push(u / 0.62, [0, 3.2, 4.8][q]); }); if (k) for (let q = 0; q < 2; q++) { const i = b + (k - 1) * 3 + q; idx.push(i, i + 1, i + 3, i + 3, i + 1, i + 4); } }); }
    const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); b.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); b.setIndex(idx); b.computeVertexNormals(); const m = new THREE.Mesh(b, new THREE.MeshLambertMaterial({ map: fenceT, transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0.85 })); m.renderOrder = 5; g.add(m); }
  const atlasMat = (t: THREE.Texture, cols: number, rowsN: number, vk = 1) => { const m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, envMapIntensity: 0.7 }); m.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float cell;').replace('#include <uv_vertex>', `#include <uv_vertex>\n vMapUv = vec2((uv.x + mod(cell, ${cols}.0)) / ${cols}.0, ((1.0 - uv.y) * ${vk.toFixed(3)} + floor(cell / ${cols}.0)) / ${rowsN}.0);`); }; m.customProgramCacheKey = () => `atlas${cols}x${rowsN}`; return m; };
  const cards = (ms: THREE.Matrix4[], cells: number[], mat: THREE.Material) => { const b = new THREE.PlaneGeometry(1, 1), im = new THREE.InstancedMesh(b, mat, ms.length); ms.forEach((m, i) => im.setMatrixAt(i, m)); b.setAttribute('cell', new THREE.InstancedBufferAttribute(new Float32Array(cells), 1)); im.receiveShadow = true; im.frustumCulled = false; g.add(im); };
  cards(ads, adRow, atlasMat(adsT, 1, 8)); cards(boards.map((b) => b.m.multiply(new THREE.Matrix4().makeScale(0.96, 1.3, 1))), boards.map((b) => b.c), (() => { const m = atlasMat(signT, 4, 1, 0.674); return m; })());
  const crowdU = { time: { value: 0 }, cheer: { value: 0 }, map: { value: crowdT } };
  { const pos: number[] = [], uv: number[] = [], idx: number[] = [], sd: number[] = []; for (const m of rows) for (let r = 0; r < 16; r++) for (let q = 0; q < 2; q++) { if (R() < 0.05) continue; const y = 1.6 + r * 0.46 + 0.20, z = -(0.9 + r * 0.82 + 0.1 + q * 0.12), w = 5.75, u0 = R() * 24 | 0, sc = 0.80, span = (2 * w) / sc / 24, h = 1.375 * sc, b = pos.length / 3, off = u0 / 24 + q * 0.0208; for (const [x, v] of [[-w, 0], [w, 0], [-w, 1], [w, 1]]) { V.set(x, y + v * h - 0.06 * sc, z).applyMatrix4(m); pos.push(V.x, V.y, V.z); uv.push(off + (x > 0 ? span : 0), 1 - v); sd.push(r * 1.7 + q * 2.9 + u0); } idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3); }
    const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); b.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); b.setAttribute('sd', new THREE.Float32BufferAttribute(sd, 1)); b.setIndex(idx);
    g.add(new THREE.Mesh(b, new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: crowdU, vertexShader: 'attribute float sd; varying vec2 vU; varying float d, s; uniform float time, cheer; void main(){ vU = uv; s = sd; vec4 p = modelViewMatrix * vec4(position, 1.0); d = length(p.xyz); gl_Position = projectionMatrix * p; }',
      fragmentShader: `uniform sampler2D map; uniform float time, cheer; varying vec2 vU; varying float d, s; ${CARD_LIGHT} float h1(float x){ return fract(sin(x * 71.3) * 913.7); } void main(){ float id = floor(vU.x * 24.0) + s * 3.0, j = abs(sin(time * (4.0 + 3.0 * h1(id)) + id)) * step(0.72 - cheer * 0.5, h1(id + 3.0)) * (0.03 + 0.09 * cheer); vec2 u = vec2(vU.x, vU.y + j); if (u.y > 0.995) discard; vec4 c = texture2D(map, u); if (c.a < 0.45) discard; float sh = 0.34; gl_FragColor = vec4(haze(lit(mix(vec3(dot(c.rgb, vec3(0.3, 0.55, 0.15))), c.rgb, 0.62) * 0.62, sh) * (0.7 + 0.5 * h1(id + 9.0)), d), 1.0); }` }))); }

  // ------------------------------------------------------------ trees: real branches near, pictures far away
  const types = def.trees, dens = def.forest, cell = 96, chunks = new Map<string, { x: number; z: number; near: THREE.Matrix4[][]; far: { m: THREE.Matrix4; t: number }[]; hi?: THREE.Object3D[]; lo?: THREE.Object3D }>(), step = quality ? 9.5 : 12.5, box = 230;
  const addTree = (x: number, z: number, t: number, s: number, close: boolean) => { const k = `${Math.floor(x / cell)},${Math.floor(z / cell)},${close ? 1 : 0}`; let c = chunks.get(k); if (!c) chunks.set(k, (c = { x: (Math.floor(x / cell) + 0.5) * cell, z: (Math.floor(z / cell) + 0.5) * cell, near: [[], [], [], []], far: [] })); const m = place(x, ground(x, z) - 0.15, z, R() * 6.28, s, s * (0.88 + R() * 0.26), s); c.far.push({ m, t }); if (close) c.near[t].push(m); };
  for (let z = z0 - box; z < z1 + box; z += step) for (let x = x0 - box; x < x1 + box; x += step) {
    const px = x + (R() - 0.5) * step * 0.95, pz = z + (R() - 0.5) * step * 0.95, d = grid(D, px, pz); if (d < 7 || d > box) continue; const f = noise(px / 95 + 5, pz / 95) * 0.6 + noise(px / 31, pz / 31 + 7) * 0.4, wood = ss(-0.75 + (1 - dens) * 0.9, -0.1 + (1 - dens) * 0.9, f) * ss(5, 26, d) + 0.05; if (R() > wood * 0.97 || (d > 110 && R() < 0.35)) continue; if (d < 60 && !free(px, pz, 4)) continue;
    const r = R(); let t = r < types[0] ? 0 : r < types[0] + types[1] ? 1 : 2; if (R() < (d < 22 ? 0.35 : 0.13)) t = 3; addTree(px, pz, t, (0.72 + R() * 0.55) * (t === 3 ? 0.8 : 1), d < 62);
  }
  const leafMat = new THREE.MeshLambertMaterial({ map: leaves, alphaTest: 0.42, side: THREE.DoubleSide, vertexColors: true, envMap: null }); leafMat.alphaToCoverage = quality > 0;
  leafMat.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;').replace('#include <opaque_fragment>', 'outgoingLight += diffuseColor.rgb * vec3(0.50, 0.55, 0.26) * 0.40;\n#include <opaque_fragment>'); };
  const farMat = new THREE.ShaderMaterial({ uniforms: { map: { value: farT }, sun: { value: SUN } }, vertexShader: `attribute float kind; varying vec2 vU; varying float d, sh; uniform vec3 sun; void main(){ vec3 c = instanceMatrix[3].xyz; float sx = length(instanceMatrix[0].xyz), sy = length(instanceMatrix[1].xyz); vec3 t = cameraPosition - c; t.y = 0.0; t = normalize(t); vec3 rt = vec3(t.z, 0.0, -t.x);
      float w = kind < 0.5 ? 18.0 : kind < 1.5 ? 23.0 : kind < 2.5 ? 15.0 : 6.0; vec3 p = c + rt * position.x * w * sx + vec3(0.0, (position.y + 0.5) * w * sy - 0.2, 0.0) + t * 1.5; vU = vec2((uv.x * 0.98 + 0.01 + kind) / 4.0, 1.0 - uv.y); sh = 0.46 + 0.26 * dot(normalize(t * 0.8 + rt * position.x * 1.4), normalize(vec3(sun.x, 0.0, sun.z))); vec4 q = viewMatrix * vec4(p, 1.0); d = length(q.xyz); gl_Position = projectionMatrix * q; }`,
    fragmentShader: `uniform sampler2D map; varying vec2 vU; varying float d, sh; ${CARD_LIGHT} void main(){ vec4 c = texture2D(map, vU); if (c.a < 0.45) discard; gl_FragColor = vec4(haze(lit(c.rgb, sh), d), 1.0); }` });
  for (const c of chunks.values()) {
    const b = new THREE.PlaneGeometry(1, 1), im = new THREE.InstancedMesh(b, farMat, c.far.length); c.far.forEach((f, i) => im.setMatrixAt(i, f.m)); b.setAttribute('kind', new THREE.InstancedBufferAttribute(new Float32Array(c.far.map((f) => f.t)), 1)); im.boundingSphere = new THREE.Sphere(new THREE.Vector3(c.x, ground(c.x, c.z) + 8, c.z), cell * 0.71 + 16); g.add(im); c.lo = im;
    if (c.near.some((a) => a.length)) { c.hi = []; c.near.forEach((a, t) => { if (!a.length) return; const m = new THREE.InstancedMesh(trees.get('tree_' + t)!.geometry, leafMat, a.length); a.forEach((q, i) => m.setMatrixAt(i, q)); m.castShadow = quality > 0; m.receiveShadow = true; m.computeBoundingSphere(); m.visible = false; g.add(m); c.hi!.push(m); }); }
  }
  g.traverse((o) => { o.matrixAutoUpdate = false; }); g.updateMatrixWorld(true); void mergeGeometries;
  const reach = [90, 130, 190][quality], red = new THREE.Color(16, 0.35, 0.2), off = new THREE.Color(0x140404), green = new THREE.Color(0.2, 9, 1.2);
  return {
    group: g, ground,
    update(cam, time, cheer) { crowdU.time.value = time; crowdU.cheer.value = cheer; for (const c of chunks.values()) { if (!c.hi) continue; const d = Math.hypot(c.x - cam.x, c.z - cam.z), near = d < reach; if (c.lo!.visible === near) { c.lo!.visible = !near; for (const h of c.hi) h.visible = near; } } },
    setLights(k, go) { lamps.forEach((m, i) => m.color.copy(go ? green : i < k ? red : off)); },
  };
}
