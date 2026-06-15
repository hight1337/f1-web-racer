import * as THREE from "three";
import { APRON_W, RUNOFF, Track } from "../track";
import { DETAIL_UV, makeGroundDetailTexture } from "../trackMesh";

type Disposables = { dispose(): void }[];

/** vertical gradient dome — deeper blue overhead, hazy at the horizon */
export function buildSky(disposables: Disposables) {
  const geo = new THREE.SphereGeometry(2900, 24, 12);
  const posAttr = geo.getAttribute("position");
  const colors: number[] = [];
  const top = new THREE.Color(0x4a93d8);
  const horizon = new THREE.Color(0xb8d9ee);
  const c = new THREE.Color();
  for (let i = 0; i < posAttr.count; i++) {
    const t = Math.max(0, Math.min(1, posAttr.getY(i) / 2900));
    c.copy(horizon).lerp(top, Math.pow(t, 0.55));
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  disposables.push(geo, mat);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -1;
  return mesh;
}

export function buildClouds(disposables: Disposables, rand: () => number) {
  const group = new THREE.Group();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  for (let i = 0; i < 14; i++) {
    const x = 24 + Math.random() * 80;
    const y = 44 + Math.random() * 36;
    const r = 14 + Math.random() * 22;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, "rgba(255,255,255,0.55)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  disposables.push(tex, mat);
  for (let i = 0; i < 10; i++) {
    const sprite = new THREE.Sprite(mat);
    const ang = rand() * Math.PI * 2;
    const dist = 900 + rand() * 1300;
    sprite.position.set(
      Math.cos(ang) * dist,
      230 + rand() * 200,
      Math.sin(ang) * dist,
    );
    const sc = 320 + rand() * 380;
    sprite.scale.set(sc, sc * 0.42, 1);
    group.add(sprite);
  }
  return group;
}

/**
 * The base ground plane. It sits at the track's low point (minY) so it can
 * never poke up through the road; the per-sample apron (buildApron) ramps the
 * road-edge terrain down onto it. Mostly seen in the distance, under fog.
 */
export function buildGround(track: Track, disposables: Disposables) {
  // subtle mottled grass so the infield isn't a flat color
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  // darker, desaturated infield grass that matches the verge/apron tone (the
  // old base + pale tint read far too bright under the new sky IBL)
  ctx.fillStyle = "#39632d";
  ctx.fillRect(0, 0, 256, 256);
  let seed = 77;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 1600; i++) {
    const g = 92 + rnd() * 34;
    ctx.fillStyle = `rgba(${38 + rnd() * 24},${g},${34 + rnd() * 20},0.5)`;
    ctx.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 4, 2 + rnd() * 4);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(140, 140);

  const geo = new THREE.CircleGeometry(3200, 48);
  // Standard (not Lambert) so the ground samples scene.environment — the same
  // soft outdoor sky IBL the car gets — instead of only the sun + hemi fill.
  // No colour tint now: the (darkened) texture carries the tone directly.
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 1,
    metalness: 0,
  });
  disposables.push(geo, mat, tex);
  const ground = new THREE.Mesh(geo, mat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = track.minY - 1; // base floor beneath the apron
  ground.receiveShadow = true;
  return ground;
}

/**
 * The graded grass apron bridging the road edge to the base ground. Built per
 * sample exactly like the verge/walls (runs broken at figure-8 crossovers):
 * the inner edge sits flush with the road height at the wall, the outer edge
 * drops toward the base floor over APRON_W. Because every vertex is derived
 * from the real sample height, the terrain meets the road perfectly — no
 * buried road, no cliff at the road edge — where a sampled heightfield could
 * not. Each sample's apron width is clipped to half the distance to the
 * nearest OTHER part of the lap, so a high section's apron can never drape
 * across a lower section's road (the cause of the buried-road artifact).
 */
export function buildApron(track: Track, disposables: Disposables) {
  const s = track.samples;
  const m = s.length;
  const floor = track.minY - 1;
  // indices this close (in lap order) are the same continuous stretch, not a
  // separate section to clip against
  const LAP_WIN = 50;

  // per-side apron width, clipped at the Voronoi midline to the nearest other
  // section, then smoothed along the loop so the outer edge isn't jagged
  const widths: number[][] = [];
  for (const side of [1, -1]) {
    const raw = new Array<number>(m);
    for (let i = 0; i < m; i++) {
      const p = s[i];
      const w = (side === 1 ? p.wn : p.wp) + RUNOFF;
      const wx = p.x + p.nx * side * w;
      const wz = p.z + p.nz * side * w;
      let best = Infinity;
      for (let j = 0; j < m; j += 3) {
        const lap = Math.min(Math.abs(i - j), m - Math.abs(i - j));
        if (lap <= LAP_WIN) continue;
        const dx = wx - s[j].x;
        const dz = wz - s[j].z;
        const d2 = dx * dx + dz * dz;
        if (d2 < best) best = d2;
      }
      raw[i] = Math.min(APRON_W, Math.max(2, Math.sqrt(best) * 0.5 - 1));
    }
    // moving-average smoothing of the width around the loop
    const sm = new Array<number>(m);
    const R = 4;
    for (let i = 0; i < m; i++) {
      let sum = 0;
      for (let k = -R; k <= R; k++) sum += raw[(i + k + m) % m];
      sm[i] = sum / (R * 2 + 1);
    }
    widths.push(sm);
  }

  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();

  for (let si = 0; si < 2; si++) {
    const side = si === 0 ? 1 : -1;
    const wArr = widths[si];
    let runStart = -1;
    const flush = (end: number) => {
      if (runStart < 0 || end - runStart < 2) {
        runStart = -1;
        return;
      }
      const offset = pos.length / 3;
      for (let i = runStart; i < end; i++) {
        const wi = i % m;
        const p = s[wi];
        const w = (side === 1 ? p.wn : p.wp) + RUNOFF;
        const apW = wArr[wi];
        const outer = w + apW;
        // outer height ramps road→floor at the same rate everywhere, so a
        // clipped (narrow) apron only descends part-way before the base ground
        // takes over rather than diving steeply to the floor
        const outerY = p.y + (floor - p.y) * Math.min(apW / APRON_W, 1);
        const ax = p.x + p.nx * side * w;
        const az = p.z + p.nz * side * w;
        const bx = p.x + p.nx * side * outer;
        const bz = p.z + p.nz * side * outer;
        pos.push(ax, p.y, az, bx, outerY, bz);
        // world-planar UVs so the detail map matches the verge's continuously
        uv.push(ax * DETAIL_UV, az * DETAIL_UV, bx * DETAIL_UV, bz * DETAIL_UV);
        // grass tone matching the (darkened) verge, same subtle banded noise
        const wob = 0.02 * Math.sin(wi * 0.5) + (0.015 * ((wi * 6271) % 11)) / 11;
        c.setRGB(0.22 + wob * 0.6, 0.4 + wob, 0.17 + wob * 0.6);
        col.push(c.r, c.g, c.b, c.r, c.g, c.b);
        if (i > runStart) {
          const a = offset + (i - runStart - 1) * 2;
          idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
      runStart = -1;
    };
    for (let i = 0; i <= m; i++) {
      // no apron under a bridge deck — it's a structure in the air, and an
      // apron there would ramp grass down over the road passing underneath
      if (i < m && !track.overlap[i] && !track.bridge[i]) {
        if (runStart < 0) runStart = i;
      } else {
        flush(i + (i === m && runStart >= 0 ? 1 : 0));
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // Standard so the apron grass picks up the outdoor sky environment fill, in
  // step with the road/verge/ground around it (see scene.environment). Shares
  // the verge's granular detail map (tinted green by the per-vertex colour).
  const detail = makeGroundDetailTexture();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: detail,
    roughness: 1,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  disposables.push(geo, mat, detail);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true; // grass apron catches the scenery's shadows
  return mesh;
}
