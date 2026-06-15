import * as THREE from "three";
import { APRON_W, RUNOFF, Track } from "./track";

export interface World {
  scene: THREE.Scene;
  dispose: () => void;
}

/** sky, lights, ground, trees, grandstands and banners around a track */
export function buildWorld(track: Track): World {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87bfe8);
  scene.fog = new THREE.Fog(0x9cc8e8, 600, 2400);

  const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x3e5f33, 0.9);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff3d6, 1.5);
  sun.position.set(300, 500, 200);
  scene.add(sun);

  const disposables: { dispose(): void }[] = [];
  const rand = makeRandom(424243);

  scene.add(buildSky(disposables));
  scene.add(buildClouds(disposables, rand));
  scene.add(buildGround(track, disposables));
  scene.add(buildApron(track, disposables));
  scene.add(buildTrees(track, disposables, rand));
  scene.add(buildGrandstands(track, disposables, rand));
  scene.add(buildBanners(track, disposables, rand));

  return {
    scene,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

function makeRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

/** vertical gradient dome — deeper blue overhead, hazy at the horizon */
function buildSky(disposables: { dispose(): void }[]) {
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

function buildClouds(disposables: { dispose(): void }[], rand: () => number) {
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
function buildGround(track: Track, disposables: { dispose(): void }[]) {
  // subtle mottled grass so the infield isn't a flat color
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#4d8a3d";
  ctx.fillRect(0, 0, 256, 256);
  let seed = 77;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 1600; i++) {
    const g = 120 + rnd() * 40;
    ctx.fillStyle = `rgba(${50 + rnd() * 30},${g},${45 + rnd() * 25},0.5)`;
    ctx.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 4, 2 + rnd() * 4);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(140, 140);

  const geo = new THREE.CircleGeometry(3200, 48);
  const mat = new THREE.MeshLambertMaterial({ map: tex, color: 0xdfffd0 });
  disposables.push(geo, mat, tex);
  const ground = new THREE.Mesh(geo, mat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = track.minY - 1; // base floor beneath the apron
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
function buildApron(track: Track, disposables: { dispose(): void }[]) {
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
        pos.push(
          p.x + p.nx * side * w, p.y, p.z + p.nz * side * w,
          p.x + p.nx * side * outer, outerY, p.z + p.nz * side * outer,
        );
        // grass tone matching the verge, with the same subtle banded noise
        const wob = 0.02 * Math.sin(wi * 0.5) + (0.015 * ((wi * 6271) % 11)) / 11;
        c.setRGB(0.24 + wob * 0.6, 0.46 + wob, 0.2 + wob * 0.6);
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
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  disposables.push(geo, mat);
  return new THREE.Mesh(geo, mat);
}

/** low-poly trees scattered outside the walls, deterministic placement */
function buildTrees(
  track: Track,
  disposables: { dispose(): void }[],
  rand: () => number,
) {
  const group = new THREE.Group();
  const trunkGeo = new THREE.CylinderGeometry(0.25, 0.38, 2.4, 7);
  const crownGeo = new THREE.ConeGeometry(2.4, 5.5, 8);
  const crown2Geo = new THREE.ConeGeometry(1.8, 3.6, 8);
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x6b4a2c });
  const crownMat = new THREE.MeshLambertMaterial({ color: 0x2f6b2a });
  const crown2Mat = new THREE.MeshLambertMaterial({ color: 0x3d7c33 });
  disposables.push(trunkGeo, crownGeo, crown2Geo, trunkMat, crownMat, crown2Mat);

  const spots: { x: number; y: number; z: number; s: number }[] = [];
  const samples = track.samples;
  for (let i = 0; i < samples.length; i += 14) {
    const p = samples[i];
    for (const side of [1, -1]) {
      if (rand() < 0.45) continue;
      const w = (side === 1 ? p.wn : p.wp) + RUNOFF;
      const d = w + 12 + rand() * 60;
      const x = p.x + p.nx * side * d + (rand() - 0.5) * 14;
      const z = p.z + p.nz * side * d + (rand() - 0.5) * 14;
      // clearance vs EVERY part of the lap — a spot can sit far from this
      // section but right on top of another one (parallel straights)
      if (track.minClearance(x, z) < 5) continue;
      spots.push({ x, y: track.groundHeightAt(x, z), z, s: 0.8 + rand() * 0.8 });
    }
  }

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, spots.length);
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, spots.length);
  const crowns2 = new THREE.InstancedMesh(crown2Geo, crown2Mat, spots.length);
  const mat4 = new THREE.Matrix4();
  spots.forEach((t, i) => {
    mat4.makeScale(t.s, t.s, t.s);
    mat4.setPosition(t.x, t.y + 1.2 * t.s, t.z);
    trunks.setMatrixAt(i, mat4);
    mat4.setPosition(t.x, t.y + 4.2 * t.s, t.z);
    crowns.setMatrixAt(i, mat4);
    mat4.setPosition(t.x, t.y + 7.0 * t.s, t.z);
    crowns2.setMatrixAt(i, mat4);
  });
  group.add(trunks, crowns, crowns2);
  return group;
}

/** a packed "crowd" texture — rows of little seated figures on dark seating */
function makeCrowdTexture(rand: () => number) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  // dark seating backdrop with a faint horizontal seam between seat rows
  ctx.fillStyle = "#1d2027";
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = "#262a33";
  ctx.fillRect(0, 30, 256, 2);

  const shirts = [
    "#e3483e", "#3d6fd4", "#e8d34c", "#eef0f4", "#43b65a",
    "#d97c2e", "#9b59d0", "#2bb6c4", "#d84d8e", "#5a6470",
  ];
  const skins = ["#e8b894", "#d49a6a", "#9c6b43", "#f0c9a6", "#7a4f2e"];

  // a faded back row first (depth), then a crisp front row on top
  const drawRow = (baseY: number, scale: number, alpha: number) => {
    ctx.globalAlpha = alpha;
    const step = 11 * scale;
    for (let x = -2; x < 256 + step; x += step) {
      const cx = x + (rand() - 0.5) * 3;
      const jitter = (rand() - 0.5) * 2;
      const bw = 8 * scale;
      const bh = 20 * scale;
      const by = baseY + jitter;
      // torso
      ctx.fillStyle = shirts[Math.floor(rand() * shirts.length)];
      ctx.fillRect(cx - bw / 2, by, bw, bh);
      // shoulders rounded off
      ctx.fillRect(cx - bw / 2 - 1, by + 3, bw + 2, bh - 3);
      // head
      ctx.fillStyle = skins[Math.floor(rand() * skins.length)];
      ctx.beginPath();
      ctx.arc(cx, by - 3 * scale, 4 * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };
  drawRow(40, 0.8, 0.45); // back row, smaller + dimmer
  drawRow(46, 1.0, 1.0); // front row, full

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(4, 1);
  return tex;
}

/**
 * Tiered grandstands facing the track: stepped concrete seating bowl packed
 * with rows of spectators, enclosed by side walls and a cantilevered roof.
 * Local +z faces the track (matches the facing rotation below).
 */
function buildGrandstands(
  track: Track,
  disposables: { dispose(): void }[],
  rand: () => number,
) {
  const group = new THREE.Group();
  const s = track.samples;
  const m = s.length;

  const W = 24; // width along the track
  const ROWS = 9;
  const RISE = 0.5; // height of each seating step
  const DEPTH = 0.85; // depth of each seating step
  const totalDepth = ROWS * DEPTH;
  const topHeight = ROWS * RISE;
  const frontZ = totalDepth / 2; // track-facing edge (+z)
  const backZ = -totalDepth / 2;

  const crowdTex = makeCrowdTexture(rand);

  // one shared box per step height — the steps nest into a solid staircase
  const stepGeos: THREE.BoxGeometry[] = [];
  for (let r = 0; r < ROWS; r++) {
    stepGeos.push(new THREE.BoxGeometry(W, (r + 1) * RISE, DEPTH));
  }
  const crowdGeo = new THREE.PlaneGeometry(W * 0.97, RISE * 1.9);
  const backWallGeo = new THREE.BoxGeometry(W, topHeight + 0.8, 0.4);
  const roofGeo = new THREE.BoxGeometry(W + 1.6, 0.3, totalDepth * 0.72);
  const fasciaGeo = new THREE.BoxGeometry(W + 1.6, 0.7, 0.16);
  const postGeo = new THREE.CylinderGeometry(0.14, 0.14, topHeight + 2.2, 8);

  // triangular side wall following the seating slope, extruded thin along x
  const wallShape = new THREE.Shape();
  wallShape.moveTo(frontZ, 0);
  wallShape.lineTo(backZ, 0);
  wallShape.lineTo(backZ, topHeight + 0.4);
  wallShape.lineTo(frontZ, RISE);
  wallShape.closePath();
  const sideWallGeo = new THREE.ExtrudeGeometry(wallShape, {
    depth: 0.4,
    bevelEnabled: false,
  });
  sideWallGeo.rotateY(-Math.PI / 2); // shape's x -> world z, extrude -> world x

  const concreteMat = new THREE.MeshLambertMaterial({ color: 0x9aa0aa });
  const crowdMat = new THREE.MeshLambertMaterial({
    map: crowdTex,
    side: THREE.DoubleSide,
  });
  const roofMat = new THREE.MeshLambertMaterial({ color: 0xdfe2e8 });
  const postMat = new THREE.MeshLambertMaterial({ color: 0x44474d });
  const accents = [0xe10600, 0x143a8c, 0x1f9e57, 0xe8a317, 0x6c4bd0].map(
    (c) => new THREE.MeshLambertMaterial({ color: c }),
  );
  disposables.push(
    crowdTex,
    ...stepGeos,
    crowdGeo,
    backWallGeo,
    roofGeo,
    fasciaGeo,
    postGeo,
    sideWallGeo,
    concreteMat,
    crowdMat,
    roofMat,
    postMat,
    ...accents,
  );

  const buildStand = (accentMat: THREE.MeshLambertMaterial) => {
    const stand = new THREE.Group();

    for (let r = 0; r < ROWS; r++) {
      const top = (r + 1) * RISE;
      const step = new THREE.Mesh(stepGeos[r], concreteMat);
      step.position.set(0, top / 2, frontZ - (r + 0.5) * DEPTH);
      stand.add(step);
      // a row of spectators standing on this tread, facing the track (+z)
      const crowd = new THREE.Mesh(crowdGeo, crowdMat);
      crowd.position.set(0, top + RISE * 0.9, frontZ - (r + 1) * DEPTH + 0.05);
      stand.add(crowd);
    }

    // enclosing side walls + back wall
    for (const sx of [-W / 2, W / 2 - 0.4]) {
      const wall = new THREE.Mesh(sideWallGeo, concreteMat);
      wall.position.x = sx;
      stand.add(wall);
    }
    const back = new THREE.Mesh(backWallGeo, concreteMat);
    back.position.set(0, (topHeight + 0.8) / 2, backZ - 0.2);
    stand.add(back);

    // cantilevered roof tilted to dip toward the track, on front posts
    const roofY = topHeight + 2.0;
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.position.set(0, roofY, -0.2);
    roof.rotation.x = 0.12;
    stand.add(roof);
    const fascia = new THREE.Mesh(fasciaGeo, accentMat);
    fascia.position.set(0, roofY - 0.35, frontZ - 0.5);
    fascia.rotation.x = 0.12;
    stand.add(fascia);
    for (const px of [-W / 2 + 1.2, 0, W / 2 - 1.2]) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(px, (topHeight + 2.2) / 2, frontZ - 0.5);
      stand.add(post);
    }
    return stand;
  };

  // Stands are placed in lined-up ROWS, never alone: a single stand reads as
  // empty, a row of them reads as a proper main straight. Spacing along the
  // track is one stand-width plus a small gap, in sample-index steps.
  const wrap = (i: number) => ((i % m) + m) % m;
  const idxStep = Math.max(1, Math.round((W + 2) / (track.length / m)));
  let accentN = 0;

  // lay `count` stands end-to-end, centered on `centerIdx`, on the given side
  const placeRow = (centerIdx: number, side: number, count: number) => {
    for (let k = 0; k < count; k++) {
      const i = wrap(centerIdx + Math.round((k - (count - 1) / 2) * idxStep));
      const p = s[i];
      const w = (side === 1 ? p.wn : p.wp) + RUNOFF;
      const d = w + 13;
      const stand = buildStand(accents[accentN++ % accents.length]);
      const sx = p.x + p.nx * side * d;
      const sz = p.z + p.nz * side * d;
      stand.position.set(sx, track.groundHeightAt(sx, sz), sz);
      stand.rotation.y = Math.atan2(p.nx * side, p.nz * side) + Math.PI;
      group.add(stand);
    }
  };

  // is a whole row clear of the rest of the lap AND on a straight enough run?
  const rowOk = (centerIdx: number, side: number, count: number) => {
    for (let k = 0; k < count; k++) {
      const i = wrap(centerIdx + Math.round((k - (count - 1) / 2) * idxStep));
      const p = s[i];
      if (Math.abs(p.curv) > 0.012) return false;
      const w = (side === 1 ? p.wn : p.wp) + RUNOFF;
      const d = w + 13;
      if (track.minClearance(p.x + p.nx * side * d, p.z + p.nz * side * d) < 8)
        return false;
    }
    return true;
  };

  // search outward from `around` for a straight where a row fits
  const findStraight = (around: number, side: number, count: number) => {
    const span = Math.floor(m * 0.18);
    for (let off = 0; off <= span; off++) {
      for (const dir of [1, -1]) {
        const c = wrap(around + dir * off);
        if (rowOk(c, side, count)) return c;
      }
    }
    return -1;
  };

  // Hero grandstands flanking the start/finish line (sample 0): 3 per side.
  // The start straight is always clear, so place these unconditionally.
  placeRow(0, 1, 3);
  placeRow(0, -1, 3);

  // Smaller stands (2 per side) at clear straights elsewhere so the rest of
  // the lap isn't bare — only where a full row actually fits.
  for (const frac of [0.34, 0.62]) {
    for (const side of [1, -1]) {
      const c = findStraight(Math.round(m * frac), side, 2);
      if (c >= 0) placeRow(c, side, 2);
    }
  }
  return group;
}

/** a single sponsor hoarding: framed panel, a logo glyph and bold wordmark */
function makeAdMaterial(
  sponsor: { name: string; bg: string; fg: string; accent: string; glyph: number },
) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  // panel + inner frame border
  ctx.fillStyle = sponsor.bg;
  ctx.fillRect(0, 0, 256, 64);
  ctx.strokeStyle = sponsor.accent;
  ctx.lineWidth = 4;
  ctx.strokeRect(3, 3, 250, 58);
  // accent bar down the left, with a logo glyph in it
  ctx.fillStyle = sponsor.accent;
  ctx.fillRect(8, 8, 44, 48);
  ctx.fillStyle = sponsor.bg;
  const cx = 30;
  const cy = 32;
  ctx.beginPath();
  if (sponsor.glyph === 0) {
    ctx.arc(cx, cy, 14, 0, Math.PI * 2);
  } else if (sponsor.glyph === 1) {
    ctx.moveTo(cx, cy - 15);
    ctx.lineTo(cx + 15, cy + 13);
    ctx.lineTo(cx - 15, cy + 13);
  } else if (sponsor.glyph === 2) {
    ctx.rect(cx - 13, cy - 13, 26, 26);
  } else {
    // chevrons
    ctx.moveTo(cx - 14, cy + 12);
    ctx.lineTo(cx - 2, cy - 14);
    ctx.lineTo(cx + 4, cy - 14);
    ctx.lineTo(cx - 8, cy + 12);
    ctx.moveTo(cx + 2, cy + 12);
    ctx.lineTo(cx + 14, cy - 14);
    ctx.lineTo(cx + 18, cy - 14);
    ctx.lineTo(cx + 6, cy + 12);
  }
  ctx.closePath();
  ctx.fill();
  // wordmark
  ctx.fillStyle = sponsor.fg;
  ctx.font = "900 30px 'Segoe UI', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(sponsor.name, 154, 34);
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  return new THREE.MeshBasicMaterial({ map: tex });
}

/**
 * Trackside advertising hoardings. Rather than a lone board here and there,
 * boards are laid end-to-end in continuous runs (up to 8) along the barrier on
 * straights — reading as proper sponsor sections lining the track, both sides.
 */
function buildBanners(
  track: Track,
  disposables: { dispose(): void }[],
  _rand: () => number,
) {
  const group = new THREE.Group();
  const s = track.samples;
  const m = s.length;

  const sponsors = [
    { name: "TURBO COLA", bg: "#d8182a", fg: "#ffffff", accent: "#ffd23c", glyph: 0 },
    { name: "WEB GP", bg: "#143a8c", fg: "#ffffff", accent: "#36b6ff", glyph: 1 },
    { name: "PIT-STOP", bg: "#16161c", fg: "#3ddc6a", accent: "#3ddc6a", glyph: 2 },
    { name: "VELOCE", bg: "#f0f0f4", fg: "#16161c", accent: "#e10600", glyph: 3 },
    { name: "AERO-X", bg: "#d97c2e", fg: "#16161c", accent: "#ffffff", glyph: 1 },
    { name: "NITRO", bg: "#5a2da0", fg: "#ffffff", accent: "#ffd23c", glyph: 0 },
    { name: "APEX TYRES", bg: "#16161c", fg: "#ffffff", accent: "#e10600", glyph: 3 },
    { name: "OCTANE", bg: "#0c7d6e", fg: "#ffffff", accent: "#9af0dc", glyph: 2 },
  ];
  const mats = sponsors.map((sp) => {
    const mat = makeAdMaterial(sp);
    disposables.push(mat.map!, mat);
    return mat;
  });

  const Wb = 4.0; // board width
  const geo = new THREE.BoxGeometry(Wb, 1.0, 0.1);
  disposables.push(geo);

  const avg = track.length / m;
  const step = Math.max(1, Math.round((Wb + 0.12) / avg)); // samples per board
  let pick = 0;

  const placeBoard = (i: number, side: number) => {
    const p = s[i % m];
    // sit just in front of the barrier (track side), readable face inward
    const w = (side === 1 ? p.wn : p.wp) + RUNOFF - 0.06;
    const board = new THREE.Mesh(geo, mats[pick++ % mats.length]);
    board.position.set(p.x + p.nx * side * w, p.y + 0.62, p.z + p.nz * side * w);
    board.rotation.y = Math.atan2(-side * p.nx, -side * p.nz);
    group.add(board);
  };

  // walk each side, filling straight stretches with runs of 4–8 boards
  for (const side of [1, -1]) {
    let i = 0;
    while (i < m) {
      let run = 0;
      while (run < 8) {
        const j = (i + run * step) % m;
        if (Math.abs(s[j].curv) > 0.005 || track.overlap[j]) break;
        run++;
      }
      if (run >= 4) {
        for (let k = 0; k < run; k++) placeBoard(i + k * step, side);
        i += run * step + step * 2; // small gap before the next section
      } else {
        i += 1;
      }
    }
  }
  return group;
}
