import * as THREE from 'three';
import type { FenceRun } from './cards';
import { place } from './kit';
import type { Site } from './site';

/** Walls, guard rails, tyre stacks and adverts all along both sides. Returns where the catch fence goes. */
export function buildBarriers(site: Site): FenceRun[] {
  const { track: tr, n, at, side, pt, put, inPit } = site;
  const corner = new Uint8Array(n * 2);
  tr.corners.forEach((c) => {
    if (c.radius > 130) return;
    const L = c.dir < 0,
      len = (c.end - c.start + n) % n;
    for (let j = -4; j < Math.min(34, len + 14); j++)
      corner[at(c.start + Math.round(len * 0.25) + j) * 2 + (L ? 0 : 1)] = 1;
  });
  const fencePts: FenceRun[] = [];
  for (const L of [true, false]) {
    const o = side(L),
      pts: { x: number; y: number; z: number; d: number; i: number }[] = [];
    let d = 0;
    for (let i = 0; i <= n; i++) {
      const p = pt(i, o.s * o.b[at(i)]),
        l = pts[pts.length - 1];
      if (l) d += Math.hypot(p.x - l.x, p.z - l.z);
      pts.push({ ...p, d, i: at(i) });
    }
    const cnt = Math.round(d / 4),
      st = d / cnt;
    let j = 0;
    const get = (v: number) => {
      while (j > 0 && pts[j].d > v) j--;
      while (j < pts.length - 2 && pts[j + 1].d < v) j++;
      const a = pts[j],
        b = pts[j + 1],
        t = (v - a.d) / Math.max(1e-6, b.d - a.d);
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, i: a.i };
    };
    let run: FenceRun | null = null;
    for (let c = 0; c < cnt; c++) {
      const a = get(c * st),
        b = get((c + 1) * st),
        q = a.i,
        x = (a.x + b.x) / 2,
        z = (a.z + b.z) / 2,
        y = (a.y + b.y) / 2,
        dx = b.x - a.x,
        dz = b.z - a.z,
        l = Math.hypot(dx, dz);
      if (l < 0.4) continue;
      let ry = Math.atan2(-dz, dx);
      const ix = -tr.tz[q] * o.s,
        iz = tr.tx[q] * o.s;
      if (Math.sin(ry) * ix + Math.cos(ry) * iz < 0) ry += Math.PI; // front looks at the road
      const pit = inPit(q),
        tyre = corner[q * 2 + (L ? 0 : 1)],
        tilt = Math.atan2(b.y - a.y, l) * (Math.cos(ry) * dx - Math.sin(ry) * dz > 0 ? 1 : -1),
        m = place(x, y - 0.04, z, ry, (l / 4) * 1.004, 1, 1).multiply(new THREE.Matrix4().makeRotationZ(tilt));
      const wall = pit || Math.floor(q / 90) % 4 === 1;
      put(wall ? 'wall' : 'armco', m, 130);
      if (tyre) {
        const k = 0.62;
        put('tyrewall', place(x + Math.sin(ry) * k, y - 0.03, z + Math.cos(ry) * k, ry, l / 4, 1, 1), 100);
      }
      const wantFence = pit || tyre || Math.floor(q / 75) % 3 === 0;
      if (wantFence) {
        put('fence_post', place(x - Math.sin(ry) * 0.35, y, z - Math.cos(ry) * 0.35, ry, l / 4, 1, 1), 130);
        if (!run) {
          run = [];
          fencePts.push(run);
        }
        const f = (e: typeof a) => new THREE.Vector3(e.x - Math.sin(ry) * 0.24, e.y, e.z - Math.cos(ry) * 0.24);
        if (!run.length) run.push({ p: f(a), u: c * st });
        run.push({ p: f(b), u: (c + 1) * st });
      } else run = null;
      if (c % 2 === 0 && !tyre && l > 3.5 && (Math.floor(q / 130) % 2 === 0 || pit)) {
        const am = place(
          x + Math.sin(ry) * (wall ? 0.13 : 0.1),
          y + (wall ? 0.7 : 0.6),
          z + Math.cos(ry) * (wall ? 0.13 : 0.1),
          ry,
          l * 1.85,
          wall ? 0.6 : 0.86,
          1,
        ).multiply(new THREE.Matrix4().makeRotationZ(tilt));
        site.advert(am, q / 26 + (L ? 3 : 0));
      }
    }
  }
  return fencePts;
}
