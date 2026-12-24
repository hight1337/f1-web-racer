import * as THREE from 'three';
import type { Track } from '../../sim/track';
import { clamp, noise, smoothstep } from './kit';
import { groundMaterial, type GroundTextures } from './surface';

export interface Land {
  mesh: THREE.Mesh;
  /** height of the ground */ height(x: number, z: number): number;
  /** metres to the nearest barrier, negative on the track */ distance(x: number, z: number): number;
  bounds: { x0: number; x1: number; z0: number; z1: number };
}
/** The country around the circuit: a grid that is fine near the track and coarse towards the horizon. */
export function buildLand(tr: Track, T: GroundTextures): Land {
  const n = tr.n,
    at = (i: number) => tr.at(i);
  let x0 = 1e9,
    x1 = -1e9,
    z0 = 1e9,
    z1 = -1e9;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, tr.x[i]);
    x1 = Math.max(x1, tr.x[i]);
    z0 = Math.min(z0, tr.z[i]);
    z1 = Math.max(z1, tr.z[i]);
  }
  const axis = (a: number, b: number) => {
    const r: number[] = [];
    for (let v = a - 260; v <= b + 260; v += 10) r.push(v);
    let st = 14,
      lo = r[0],
      hi = r[r.length - 1];
    while (hi < b + 4200) {
      hi += st;
      lo -= st;
      st *= 1.32;
      r.push(hi);
      r.unshift(lo);
    }
    return r;
  };
  const ax = axis(x0, x1),
    az = axis(z0, z1),
    nx = ax.length,
    nz = az.length,
    H = new Float32Array(nx * nz),
    D = new Float32Array(nx * nz),
    coarse: number[] = [];
  for (let i = 0; i < n; i += 6) coarse.push(i);
  const hills = (x: number, z: number, d: number) =>
    (noise(x / 170, z / 170) * 3 + noise(x / 60 + 9, z / 60) * 1.1) * smoothstep(12, 130, d) +
    (noise(x / 720 + 3, z / 720) * 0.5 + 0.55) * 95 * smoothstep(350, 1900, d);
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const x = ax[i],
        z = az[j];
      let sw = 0,
        sy = 0,
        b = 0,
        bd = 1e18;
      for (const q of coarse) {
        const d = (tr.x[q] - x) ** 2 + (tr.z[q] - z) ** 2;
        if (d < bd) {
          bd = d;
          b = q;
        }
        const w = 1 / (d * d + 1);
        sw += w;
        sy += w * tr.y[q];
      }
      for (let q = b - 5; q <= b + 5; q++) {
        const k = at(q),
          d = (tr.x[k] - x) ** 2 + (tr.z[k] - z) ** 2;
        if (d < bd) {
          bd = d;
          b = k;
        }
      }
      const lat = (x - tr.x[b]) * tr.tz[b] - (z - tr.z[b]) * tr.tx[b],
        bar = lat > 0 ? tr.bl[b] : tr.br[b],
        dist = Math.sqrt(bd),
        over = dist - bar,
        edge = tr.height(b, 0, Math.sign(lat) * bar);
      let h = sy / sw;
      h += (edge - h) * Math.exp(-Math.max(0, over) / 25);
      H[j * nx + i] = over < 0.5 ? edge - 1.7 : h + hills(x, z, over) - 0.1;
      D[j * nx + i] = over;
    }
  const find = (a: number[], v: number) => {
    let l = 0,
      h = a.length - 2;
    while (l < h) {
      const m = (l + h + 1) >> 1;
      if (a[m] <= v) l = m;
      else h = m - 1;
    }
    return l;
  };
  const grid = (F: Float32Array, x: number, z: number) => {
    const i = find(ax, x),
      j = find(az, z),
      u = clamp((x - ax[i]) / (ax[i + 1] - ax[i]), 0, 1),
      v = clamp((z - az[j]) / (az[j + 1] - az[j]), 0, 1),
      q = j * nx + i;
    return (F[q] * (1 - u) + F[q + 1] * u) * (1 - v) + (F[q + nx] * (1 - u) + F[q + nx + 1] * u) * v;
  };
  const build = () => {
    const pos = new Float32Array(nx * nz * 3),
      far = new Float32Array(nx * nz),
      idx: number[] = [];
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const q = j * nx + i;
        pos.set([ax[i], H[q], az[j]], q * 3);
        far[q] = D[q];
        if (i < nx - 1 && j < nz - 1) idx.push(q, q + nx, q + 1, q + 1, q + nx, q + nx + 1);
      }
    const b = new THREE.BufferGeometry();
    b.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    b.setAttribute('aFar', new THREE.BufferAttribute(far, 1));
    b.setIndex(idx);
    b.computeVertexNormals();
    const m = new THREE.Mesh(
      b,
      groundMaterial(
        T,
        `vec3 c; vec2 nn; grassAt(P, c, nn); float f = smoothstep(150.0, 420.0, vFar); vec3 m1 = mac(P / 900.0), m2 = mac(P / 160.0); vec3 wood = vec3(0.030, 0.048, 0.017) * mix(0.55, 1.5, m2.r), field = mix(vec3(0.15, 0.17, 0.05), vec3(0.075, 0.11, 0.03), m1.g) * mix(0.8, 1.2, m2.g); vec3 fc = mix(field, wood, smoothstep(0.42, 0.56, m1.r * 0.7 + m2.b * 0.3)); c = mix(c, fc, f); gc = c; gN = nn * (1.0 - f) + (m2.rg - 0.5) * f * 1.4;`,
        'varying float vFar;',
        'attribute float aFar;',
        0.97,
      ),
    );
    m.receiveShadow = true;
    return m;
  };
  return {
    mesh: build(),
    height: (x, z) => grid(H, x, z),
    distance: (x, z) => grid(D, x, z),
    bounds: { x0, x1, z0, z1 },
  };
}
