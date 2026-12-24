import * as THREE from 'three';
import { DS } from '../../sim/track';
import { place } from './kit';
import type { Site } from './site';

/** The pit building against the main straight, the big stand opposite and smaller ones at the sharpest corners.
 *  Returns the grandstand modules, to be filled with people. */
export function buildStands(site: Site): THREE.Matrix4[] {
  const { track: tr, put, spot, free, used } = site;
  const mods = 15;
  for (let k = 0; k < mods; k++) {
    const i = Math.round((-150 + k * 12) / DS),
      a = spot(i, site.pitLeft, 7.2);
    put('pit', place(a.x, a.y - 0.05, a.z, a.ry, 1.003, 1, 1), 400);
    used.push([a.x, a.z, 20]);
  }
  {
    const a = spot(Math.round(46 / DS), site.pitLeft, 13);
    put('tower', place(a.x, a.y - 0.3, a.z, a.ry));
    used.push([a.x, a.z, 10]);
  }
  const rows: THREE.Matrix4[] = [],
    stand = (i: number, L: boolean, off: number) => {
      const a = spot(i, L, off),
        fx = a.x - Math.sin(a.ry) * 7,
        fz = a.z - Math.cos(a.ry) * 7;
      if (!free(fx, fz, 1)) return false;
      put('stand', place(a.x, a.y - 0.25, a.z, a.ry, 1.002, 1, 1), 300);
      rows.push(place(a.x, a.y - 0.25, a.z, a.ry));
      return true;
    };
  const standAt = (i0: number, count: number, L: boolean, off: number) => {
    const done: [number, number, number][] = [];
    for (let k = 0; k < count; k++) {
      const i = i0 + Math.round((k * 12) / DS);
      if (stand(i, L, off)) {
        const a = spot(i, L, off);
        done.push([a.x - Math.sin(a.ry) * 7, a.z - Math.cos(a.ry) * 7, 11]);
      }
    }
    used.push(...done);
  };
  standAt(Math.round(-170 / DS), 22, !site.pitLeft, 5.5);
  const sharp = tr.corners
    .filter((c) => c.radius < 110)
    .sort((a, b) => a.radius - b.radius)
    .slice(0, 7);
  for (const c of sharp) standAt(c.start - Math.round(95 / DS), 6, c.dir < 0, 6);
  return rows;
}

/** The gantry over the start line. Returns one material per start light. */
export function buildGantry(site: Site): THREE.MeshBasicMaterial[] {
  const { track: tr, group: g, pt, put } = site;
  const lampGeo = new THREE.SphereGeometry(0.17, 14, 8),
    lamps: THREE.MeshBasicMaterial[] = [];
  const gw = Math.max(tr.bl[0], tr.br[0]) + 1.6;
  {
    const h = Math.atan2(tr.tx[0], tr.tz[0]),
      k = gw / 11.5,
      y = tr.y[0],
      cen = pt(0, 0),
      gm = place(cen.x, y, cen.z, h + Math.PI, k, 1, 1);
    put('gantry', gm);
    const grp = new THREE.Group();
    grp.applyMatrix4(gm);
    for (let j = 0; j < 5; j++)
      for (let r = 0; r < 2; r++) {
        const m = (lamps[j] ??= new THREE.MeshBasicMaterial({ color: 0x140404 })),
          o = new THREE.Mesh(lampGeo, m);
        o.position.set(-2.6 + j * 1.3, 6.95 - r * 0.52, 0.76);
        o.scale.set(1 / k, 1, 0.4);
        grp.add(o);
      }
    g.add(grp);
    const b = place(cen.x - Math.sin(h) * 0.62, y + 8.0, cen.z - Math.cos(h) * 0.62, h + Math.PI, 9, 1.12, 1);
    site.advert(b, 1);
  }
  return lamps;
}

/** Braking boards, marshal posts, camera towers and screens. */
export function buildPosts(site: Site) {
  const { track: tr, line, n, at, side, pt, put, spot, free, used } = site;
  for (const c of tr.corners) {
    // braking boards count back from where the drivers brake
    let br = -1;
    for (let j = 0; j < 130; j++) {
      const q = at(c.start - j);
      if (line.v[q] > line.v[at(q + 1)] + 0.05) br = q;
      else if (br >= 0) break;
    }
    const turn = at(c.start + 4);
    if (c.radius > 110 || line.v[at(c.start - 60)] < 55) continue;
    [150, 100, 50].forEach((d, k) => {
      const L = c.dir < 0,
        o = side(L),
        q = at(turn - Math.round(d / DS)),
        lat = o.s * Math.min(o.b[q] - 1.2, o.w[q] + 4.2),
        p = pt(q, lat),
        ry = Math.atan2(-tr.tx[q], -tr.tz[q]),
        m = place(p.x, p.y - 0.1, p.z, ry, 1, 0.82, 1);
      put('sign', m);
      site.board(m, k);
    });
  }
  tr.drs.forEach((z) => {
    const q = z.from,
      o = side(true),
      p = pt(q, o.b[q] - 1.2),
      m = place(p.x, p.y - 0.1, p.z, Math.atan2(-tr.tx[q], -tr.tz[q]), 1, 0.82, 1);
    put('sign', m);
    site.board(m, 3);
  });
  for (let i = 100; i < n - 100; i += 130) {
    const L = i % 260 === 100,
      a = spot(i, L, 2.4);
    if (free(a.x, a.z, 0.5)) {
      put('marshal', place(a.x, a.y - 0.1, a.z, a.ry));
      used.push([a.x, a.z, 3]);
    }
    const b = spot(i + 60, !L, 0.55);
    put('lightpanel', place(b.x, b.y, b.z, Math.atan2(-tr.tx[b.q], -tr.tz[b.q])));
  }
  tr.corners.forEach((c, k) => {
    const a = spot(c.apex, c.dir < 0, 9, 0);
    if (k % 2 === 0 && free(a.x, a.z, 3)) {
      put('camtower', place(a.x, a.y - 0.2, a.z, a.ry));
      used.push([a.x, a.z, 4]);
    }
    if (k % 3 === 1) {
      const b = spot(c.end + 30, c.dir < 0, 14);
      if (free(b.x, b.z, 6)) {
        put('screen', place(b.x, b.y - 0.2, b.z, b.ry));
        used.push([b.x, b.z, 8]);
        site.advert(place(b.x + Math.sin(b.ry) * 0.5, b.y + 6.1, b.z + Math.cos(b.ry) * 0.5, b.ry, 9.8, 5.4, 1), k);
      }
    }
  });
}

export function buildBridges(site: Site) {
  const { track: tr, def, n, pt, put, spot, used } = site;
  for (const f of def.bridges ?? [0.3, 0.6]) {
    const q = Math.round(f * n),
      p = pt(q, 0),
      h = Math.atan2(tr.tx[q], tr.tz[q]),
      k = Math.max(1, (Math.max(tr.bl[q], tr.br[q]) + 1.4) / 14.3);
    if (k > 1.5) continue;
    put('bridge', place(p.x, tr.y[q], p.z, h + Math.PI, k, 1, 1));
    for (const r of [0, 1]) {
      site.advert(
        place(
          p.x - Math.sin(h) * 1.36 * (r ? -1 : 1),
          tr.y[q] + 8.3,
          p.z - Math.cos(h) * 1.36 * (r ? -1 : 1),
          h + (r ? 0 : Math.PI),
          16,
          1.9,
          1,
        ),
        q + 5,
      );
    }
    for (const L of [true, false]) {
      const a = spot(q, L, 3);
      used.push([a.x, a.z, 5]);
    }
  }
}

/** lorries and tents behind the pits */
export function buildPaddock(site: Site) {
  const { random: R, put, spot, free, used } = site;
  for (let k = 0; k < 26; k++) {
    const a = spot(
      Math.round((-150 + (k % 13) * 13) / DS),
      site.pitLeft,
      30 + (k > 12 ? 14 : 0),
      k % 3 ? 0 : Math.PI / 2,
    );
    if (free(a.x, a.z, 4)) {
      put(R() < 0.6 ? 'truck' : 'tent', place(a.x, a.y - 0.1, a.z, a.ry));
      used.push([a.x, a.z, 7]);
    }
  }
}
