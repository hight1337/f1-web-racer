import * as THREE from 'three';
import type { Site } from './site';
import { CARD_LIGHT } from './surface';

const V = new THREE.Vector3();

/** points along the top of the barriers where the fence stands; u is the distance along it */
export type FenceRun = { p: THREE.Vector3; u: number }[];

export function buildFence(site: Site, runs: FenceRun[], fenceT: THREE.Texture) {
  const { track: tr, group: g } = site,
    near = { i: 0, t: 0, lat: 0, s: 0 };
  {
    const pos: number[] = [],
      uv: number[] = [],
      idx: number[] = [],
      prof = [
        [0, 1.0],
        [0, 3.0],
        [0.62, 3.74],
      ];
    for (const run of runs) {
      const b = pos.length / 3;
      run.forEach(({ p, u }, k) => {
        const a = run[Math.max(0, k - 1)].p,
          c = run[Math.min(run.length - 1, k + 1)].p;
        V.subVectors(c, a).setY(0).normalize();
        tr.near(p.x, p.z, -1, near);
        const s = near.lat > 0 ? -1 : 1;
        prof.forEach(([o, h], q) => {
          pos.push(p.x + tr.tz[near.i] * o * s, p.y + h, p.z - tr.tx[near.i] * o * s);
          uv.push(u / 0.62, [0, 3.2, 4.8][q]);
        });
        if (k)
          for (let q = 0; q < 2; q++) {
            const i = b + (k - 1) * 3 + q;
            idx.push(i, i + 1, i + 3, i + 3, i + 1, i + 4);
          }
      });
    }
    const b = new THREE.BufferGeometry();
    b.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    b.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    b.setIndex(idx);
    b.computeVertexNormals();
    const m = new THREE.Mesh(
      b,
      new THREE.MeshLambertMaterial({
        map: fenceT,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        opacity: 0.85,
      }),
    );
    m.renderOrder = 5;
    g.add(m);
  }
}

/** a picture out of a sheet of `cols` by `rowsN` */
const atlasMat = (t: THREE.Texture, cols: number, rowsN: number, vk = 1) => {
  const m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, envMapIntensity: 0.7 });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float cell;')
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>\n vMapUv = vec2((uv.x + mod(cell, ${cols}.0)) / ${cols}.0, ((1.0 - uv.y) * ${vk.toFixed(3)} + floor(cell / ${cols}.0)) / ${rowsN}.0);`,
      );
  };
  m.customProgramCacheKey = () => `atlas${cols}x${rowsN}`;
  return m;
};

/** flat pictures, all in one draw call */
function pictures(ms: THREE.Matrix4[], cells: number[], mat: THREE.Material) {
  const b = new THREE.PlaneGeometry(1, 1),
    im = new THREE.InstancedMesh(b, mat, ms.length);
  ms.forEach((m, i) => im.setMatrixAt(i, m));
  b.setAttribute('cell', new THREE.InstancedBufferAttribute(new Float32Array(cells), 1));
  im.receiveShadow = true;
  im.frustumCulled = false;
  return im;
}

export function buildSigns(site: Site, adsT: THREE.Texture, signT: THREE.Texture) {
  const { ads, boards } = site,
    fit = new THREE.Matrix4().makeScale(0.96, 1.3, 1);
  site.group.add(
    pictures(
      ads.map((a) => a.m),
      ads.map((a) => a.picture),
      atlasMat(adsT, 1, 8),
    ),
    pictures(
      boards.map((b) => b.m.clone().multiply(fit)),
      boards.map((b) => b.picture),
      atlasMat(signT, 4, 1, 0.674),
    ),
  );
}

export interface Crowd {
  time: { value: number };
  /** 0..1, how wild they are */ cheer: { value: number };
}
/** rows: one matrix for every grandstand module */
export function buildCrowd(site: Site, rows: THREE.Matrix4[], crowdT: THREE.Texture): Crowd {
  const { group: g, random: R } = site;
  const crowdU = { time: { value: 0 }, cheer: { value: 0 }, map: { value: crowdT } };
  {
    const pos: number[] = [],
      uv: number[] = [],
      idx: number[] = [],
      sd: number[] = [];
    for (const m of rows)
      for (let r = 0; r < 16; r++)
        for (let q = 0; q < 2; q++) {
          if (R() < 0.05) continue;
          const y = 1.6 + r * 0.46 + 0.2,
            z = -(0.9 + r * 0.82 + 0.1 + q * 0.12),
            w = 5.75,
            u0 = (R() * 24) | 0,
            sc = 0.8,
            span = (2 * w) / sc / 24,
            h = 1.375 * sc,
            b = pos.length / 3,
            off = u0 / 24 + q * 0.0208;
          for (const [x, v] of [
            [-w, 0],
            [w, 0],
            [-w, 1],
            [w, 1],
          ]) {
            V.set(x, y + v * h - 0.06 * sc, z).applyMatrix4(m);
            pos.push(V.x, V.y, V.z);
            uv.push(off + (x > 0 ? span : 0), 1 - v);
            sd.push(r * 1.7 + q * 2.9 + u0);
          }
          idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
        }
    const b = new THREE.BufferGeometry();
    b.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    b.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    b.setAttribute('sd', new THREE.Float32BufferAttribute(sd, 1));
    b.setIndex(idx);
    g.add(
      new THREE.Mesh(
        b,
        new THREE.ShaderMaterial({
          side: THREE.DoubleSide,
          uniforms: crowdU,
          vertexShader:
            'attribute float sd; varying vec2 vU; varying float d, s; uniform float time, cheer; void main(){ vU = uv; s = sd; vec4 p = modelViewMatrix * vec4(position, 1.0); d = length(p.xyz); gl_Position = projectionMatrix * p; }',
          fragmentShader: `uniform sampler2D map; uniform float time, cheer; varying vec2 vU; varying float d, s; ${CARD_LIGHT} float h1(float x){ return fract(sin(x * 71.3) * 913.7); } void main(){ float id = floor(vU.x * 24.0) + s * 3.0, j = abs(sin(time * (4.0 + 3.0 * h1(id)) + id)) * step(0.72 - cheer * 0.5, h1(id + 3.0)) * (0.03 + 0.09 * cheer); vec2 u = vec2(vU.x, vU.y + j); if (u.y > 0.995) discard; vec4 c = texture2D(map, u); if (c.a < 0.45) discard; float sh = 0.34; gl_FragColor = vec4(haze(lit(mix(vec3(dot(c.rgb, vec3(0.3, 0.55, 0.15))), c.rgb, 0.62) * 0.62, sh) * (0.7 + 0.5 * h1(id + 9.0)), d), 1.0); }`,
        }),
      ),
    );
  }
  return crowdU;
}
