import * as THREE from 'three';
import type { Track } from '../../sim/track';

/** Building blocks for everything around the road. */
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const M4 = new THREE.Matrix4(),
  Q = new THREE.Quaternion(),
  UP = new THREE.Vector3(0, 1, 0),
  V = new THREE.Vector3(),
  S1 = new THREE.Vector3();
/** the same numbers every time, so a circuit always looks the same */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** smooth value noise, about -1..1 */
export function noise(x: number, z: number) {
  const h = (a: number, b: number) => {
      const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
      return s - Math.floor(s);
    },
    i = Math.floor(x),
    j = Math.floor(z),
    f = x - i,
    g = z - j,
    u = f * f * (3 - 2 * f),
    v = g * g * (3 - 2 * g);
  return (
    (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) * 2 + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v * 2 - 1
  );
}
/** where a model stands: position, turn around the vertical, size */
export const place = (x: number, y: number, z: number, ry: number, sx = 1, sy = sx, sz = sx) =>
  M4.compose(V.set(x, y, z), Q.setFromAxisAngle(UP, ry), S1.set(sx, sy, sz)).clone();

export type Fill = (i: number, col: number) => { x: number; y: number; z: number; a: number[] };
/** strip following the lap, cut into pieces so that only the visible ones are drawn */
export function ribbon(
  tr: Track,
  cols: number,
  names: [string, number][],
  fill: Fill,
  mat: THREE.Material,
  out: THREE.Group,
  skip?: (i: number) => boolean,
  shadow = false,
) {
  const CH = 60;
  for (let c0 = 0; c0 < tr.n; c0 += CH) {
    const len = Math.min(CH, tr.n - c0),
      pos: number[] = [],
      at: number[][] = names.map(() => []),
      idx: number[] = [];
    let any = false;
    for (let j = 0; j <= len; j++)
      for (let c = 0; c < cols; c++) {
        const v = fill(c0 + j, c);
        pos.push(v.x, v.y, v.z);
        let q = 0;
        names.forEach(([, k], ni) => {
          for (let e = 0; e < k; e++) at[ni].push(v.a[q++]);
        });
      }
    for (let j = 0; j < len; j++) {
      if (skip?.(c0 + j)) continue;
      any = true;
      for (let c = 0; c < cols - 1; c++) {
        const a = j * cols + c,
          b = a + cols;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
    if (!any) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    names.forEach(([n, k], ni) => g.setAttribute(n, new THREE.Float32BufferAttribute(at[ni], k)));
    g.setIndex(idx);
    g.computeVertexNormals();
    const nr = g.attributes.normal as THREE.BufferAttribute;
    let up = 0;
    for (let q = 0; q < nr.count; q++) up += nr.getY(q);
    if (up < 0) {
      for (let q = 0; q < idx.length; q += 3) {
        const t = idx[q];
        idx[q] = idx[q + 1];
        idx[q + 1] = t;
      }
      g.setIndex(idx);
      g.computeVertexNormals();
    }
    // seams between pieces: normals from the surface itself
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    m.castShadow = shadow;
    m.matrixAutoUpdate = false;
    out.add(m);
  }
}
/** many copies of a model, grouped by area for culling */
export class Copies {
  private cells = new Map<string, THREE.Matrix4[]>();
  add(m: THREE.Matrix4, cell = 170) {
    const k = `${Math.floor(m.elements[12] / cell)},${Math.floor(m.elements[14] / cell)}`;
    let a = this.cells.get(k);
    if (!a) this.cells.set(k, (a = []));
    a.push(m.clone());
  }
  build(geo: THREE.BufferGeometry, mat: THREE.Material, out: THREE.Object3D, cast = true) {
    const r: THREE.InstancedMesh[] = [];
    for (const a of this.cells.values()) {
      const im = new THREE.InstancedMesh(geo, mat, a.length);
      a.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = cast;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      im.matrixAutoUpdate = false;
      out.add(im);
      r.push(im);
    }
    return r;
  }
}
