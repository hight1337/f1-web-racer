import * as THREE from 'three';
import { SUN } from '../sky';
import { noise, place, smoothstep } from './kit';
import type { Site } from './site';
import { CARD_LIGHT } from './surface';

/** how far real branches are drawn at each quality level, metres */
const REACH = [90, 130, 190];

/** Real branches near the camera, pictures far away. Returns the function that swaps them. */
export function buildTrees(
  site: Site,
  trees: Map<string, THREE.Mesh>,
  leaves: THREE.Texture,
  farT: THREE.Texture,
): (cam: THREE.Vector3) => void {
  const { group: g, random: R, def, quality, land } = site,
    free = site.free;
  const { x0, x1, z0, z1 } = land.bounds,
    types = def.trees,
    dens = def.forest,
    cell = 96,
    chunks = new Map<
      string,
      {
        x: number;
        z: number;
        near: THREE.Matrix4[][];
        far: { m: THREE.Matrix4; t: number }[];
        hi?: THREE.Object3D[];
        lo?: THREE.Object3D;
      }
    >(),
    step = quality ? 9.5 : 12.5,
    box = 230;
  const addTree = (x: number, z: number, t: number, s: number, close: boolean) => {
    const k = `${Math.floor(x / cell)},${Math.floor(z / cell)},${close ? 1 : 0}`;
    let c = chunks.get(k);
    if (!c)
      chunks.set(
        k,
        (c = {
          x: (Math.floor(x / cell) + 0.5) * cell,
          z: (Math.floor(z / cell) + 0.5) * cell,
          near: [[], [], [], []],
          far: [],
        }),
      );
    const m = place(x, land.height(x, z) - 0.15, z, R() * 6.28, s, s * (0.88 + R() * 0.26), s);
    c.far.push({ m, t });
    if (close) c.near[t].push(m);
  };
  for (let z = z0 - box; z < z1 + box; z += step)
    for (let x = x0 - box; x < x1 + box; x += step) {
      const px = x + (R() - 0.5) * step * 0.95,
        pz = z + (R() - 0.5) * step * 0.95,
        d = land.distance(px, pz);
      if (d < 7 || d > box) continue;
      const f = noise(px / 95 + 5, pz / 95) * 0.6 + noise(px / 31, pz / 31 + 7) * 0.4,
        wood = smoothstep(-0.75 + (1 - dens) * 0.9, -0.1 + (1 - dens) * 0.9, f) * smoothstep(5, 26, d) + 0.05;
      if (R() > wood * 0.97 || (d > 110 && R() < 0.35)) continue;
      if (d < 60 && !free(px, pz, 4)) continue;
      const r = R();
      let t = r < types[0] ? 0 : r < types[0] + types[1] ? 1 : 2;
      if (R() < (d < 22 ? 0.35 : 0.13)) t = 3;
      addTree(px, pz, t, (0.72 + R() * 0.55) * (t === 3 ? 0.8 : 1), d < 62);
    }
  const leafMat = new THREE.MeshLambertMaterial({
    map: leaves,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    vertexColors: true,
    envMap: null,
  });
  leafMat.alphaToCoverage = quality > 0;
  leafMat.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <normal_fragment_begin>',
        'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;',
      )
      .replace(
        '#include <opaque_fragment>',
        'outgoingLight += diffuseColor.rgb * vec3(0.50, 0.55, 0.26) * 0.40;\n#include <opaque_fragment>',
      );
  };
  const farMat = new THREE.ShaderMaterial({
    uniforms: { map: { value: farT }, sun: { value: SUN } },
    vertexShader: `attribute float kind; varying vec2 vU; varying float d, sh; uniform vec3 sun; void main(){ vec3 c = instanceMatrix[3].xyz; float sx = length(instanceMatrix[0].xyz), sy = length(instanceMatrix[1].xyz); vec3 t = cameraPosition - c; t.y = 0.0; t = normalize(t); vec3 rt = vec3(t.z, 0.0, -t.x);
      float w = kind < 0.5 ? 18.0 : kind < 1.5 ? 23.0 : kind < 2.5 ? 15.0 : 6.0; vec3 p = c + rt * position.x * w * sx + vec3(0.0, (position.y + 0.5) * w * sy - 0.2, 0.0) + t * 1.5; vU = vec2((uv.x * 0.98 + 0.01 + kind) / 4.0, 1.0 - uv.y); sh = 0.46 + 0.26 * dot(normalize(t * 0.8 + rt * position.x * 1.4), normalize(vec3(sun.x, 0.0, sun.z))); vec4 q = viewMatrix * vec4(p, 1.0); d = length(q.xyz); gl_Position = projectionMatrix * q; }`,
    fragmentShader: `uniform sampler2D map; varying vec2 vU; varying float d, sh; ${CARD_LIGHT} void main(){ vec4 c = texture2D(map, vU); if (c.a < 0.45) discard; gl_FragColor = vec4(haze(lit(c.rgb, sh), d), 1.0); }`,
  });
  for (const c of chunks.values()) {
    const b = new THREE.PlaneGeometry(1, 1),
      im = new THREE.InstancedMesh(b, farMat, c.far.length);
    c.far.forEach((f, i) => im.setMatrixAt(i, f.m));
    b.setAttribute('kind', new THREE.InstancedBufferAttribute(new Float32Array(c.far.map((f) => f.t)), 1));
    im.boundingSphere = new THREE.Sphere(new THREE.Vector3(c.x, land.height(c.x, c.z) + 8, c.z), cell * 0.71 + 16);
    g.add(im);
    c.lo = im;
    if (c.near.some((a) => a.length)) {
      c.hi = [];
      c.near.forEach((a, t) => {
        if (!a.length) return;
        const m = new THREE.InstancedMesh(trees.get('tree_' + t)!.geometry, leafMat, a.length);
        a.forEach((q, i) => m.setMatrixAt(i, q));
        m.castShadow = quality > 0;
        m.receiveShadow = true;
        m.computeBoundingSphere();
        m.visible = false;
        g.add(m);
        c.hi!.push(m);
      });
    }
  }
  const reach = REACH[quality],
    mixed = [...chunks.values()].filter((c) => c.hi);
  return (cam) => {
    for (const c of mixed) {
      const near = Math.hypot(c.x - cam.x, c.z - cam.z) < reach;
      if (c.lo!.visible !== near) continue;
      c.lo!.visible = !near;
      for (const h of c.hi!) h.visible = near;
    }
  };
}
