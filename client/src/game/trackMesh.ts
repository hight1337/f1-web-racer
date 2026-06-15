import * as THREE from "three";
import { DOWNFORCE, DOWNFORCE_MAX, GRIP_BASE } from "./physics";
import { ASPHALT_RUNOFF, BRIDGE_DECK, KERB_W, ROAD_Y, RUNOFF, Track } from "./track";

export interface TrackVisual {
  group: THREE.Group;
  /** 5 start lights, index 0..4; tint via setStartLights */
  setStartLights: (lit: number, green: boolean) => void;
  dispose: () => void;
}

export function buildTrackVisual(track: Track): TrackVisual {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];

  // big near-flat surfaces RECEIVE the sun's shadows; the upright structures
  // (walls, gantry, bridges, marker boards) CAST them. Flat ground decals (edge
  // lines, start line, grid boxes) are left out — a shadow on a painted line
  // adds nothing and only risks z-fighting with the road beneath it.
  const verge = buildVerge(track, disposables);
  verge.receiveShadow = true;
  group.add(verge);
  const road = buildRoad(track, disposables);
  road.receiveShadow = true;
  group.add(road);
  const bridges = buildBridges(track, disposables);
  castAndReceive(bridges);
  group.add(bridges);
  group.add(buildEdgeLines(track, disposables));
  const kerbs = buildKerbs(track, disposables);
  kerbs.receiveShadow = true;
  group.add(kerbs);
  const walls = buildWalls(track, disposables);
  walls.castShadow = true;
  group.add(walls);
  group.add(buildStartLine(track, disposables));
  group.add(buildGridSlots(track, disposables));
  const markers = buildBrakeMarkers(track, disposables);
  castAndReceive(markers);
  group.add(markers);

  const { gantry, setStartLights } = buildGantry(track, disposables);
  castAndReceive(gantry);
  group.add(gantry);
  setStartLights(0, false);

  return {
    group,
    setStartLights,
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}

/** flag every mesh under an object as both a shadow caster and receiver */
function castAndReceive(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });
}

function buildRoad(track: Track, disposables: { dispose(): void }[]) {
  const s = track.samples;
  const m = s.length;
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();

  // 6 verts per sample: paved runoff | racing surface | paved runoff,
  // with duplicated boundary verts so the color edge stays crisp
  const V = 6;
  for (let i = 0; i < m; i++) {
    const p = s[i];
    // paved surface: asphalt runoff | racing surface | asphalt runoff. The
    // gravel/grass verge out to the wall is a separate mesh (buildVerge).
    const offsets = [
      p.wn + ASPHALT_RUNOFF, p.wn, p.wn,
      -p.wp, -p.wp, -(p.wp + ASPHALT_RUNOFF),
    ];
    const y = p.y + ROAD_Y;
    for (const o of offsets) {
      pos.push(p.x + p.nx * o, y, p.z + p.nz * o);
      uv.push(o / 9, p.dist / 9); // tiling coords for the asphalt grain
    }
    // The asphalt TONE comes from the (dark, aggregate) grain map; these vertex
    // colours are multipliers that carry the banded shade variation AND clearly
    // separate the two surfaces: the central RACING lane is lighter (clean,
    // driven-in tarmac) while the paved RUN-OFF aprons either side are darker,
    // so where you should drive reads at a glance.
    const wobble = 0.05 * Math.sin(i * 0.7) + (0.04 * ((i * 7919) % 13)) / 13;
    const racing = 0.98 + wobble;
    const runoff = 0.58 + wobble;
    c.setRGB(runoff, runoff, runoff + 0.008);
    col.push(c.r, c.g, c.b, c.r, c.g, c.b); // runoff pair (outer, inner)
    c.setRGB(racing, racing, racing + 0.014);
    col.push(c.r, c.g, c.b, c.r, c.g, c.b); // racing surface pair
    c.setRGB(runoff, runoff, runoff + 0.008);
    col.push(c.r, c.g, c.b, c.r, c.g, c.b); // runoff pair
    const j = (i + 1) % m;
    for (const k of [0, 2, 4]) {
      const a = i * V + k;
      const b = j * V + k;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // track direction (CW vs CCW) varies per circuit, so the winding isn't
  // guaranteed — render both faces
  const grain = makeAsphaltTexture();
  // Standard (not Lambert) so the asphalt samples scene.environment — soft sky
  // fill across the whole surface, the same model the car is lit by. High
  // roughness keeps it matte: a faint sheen, never a mirror.
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: grain, // near-white noise, multiplies the vertex tint
    roughness: 0.92,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  disposables.push(geo, mat, grain);
  return new THREE.Mesh(geo, mat);
}

const clamp8 = (n: number) => (n < 0 ? 0 : n > 255 ? 255 : n);

/**
 * Dark asphalt: a mid-dark base, fine grain, and scattered aggregate stones
 * (mostly darker, a few lighter) so the surface reads as real tarmac rather
 * than flat grey. Tagged sRGB so it decodes to the right (darker) linear tone
 * under the PBR/IBL pipeline. This map carries the asphalt TONE; the road's
 * vertex colours are near-white multipliers (see buildRoad).
 */
function makeAsphaltTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  let seed = 9001;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  ctx.fillStyle = "#5b5b60";
  ctx.fillRect(0, 0, 256, 256);
  // aggregate: small stones, ~70% darker chips, ~30% lighter flecks
  for (let k = 0; k < 2200; k++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const r = 0.6 + rand() * 1.9;
    const v = rand() < 0.7 ? 40 + rand() * 34 : 130 + rand() * 70;
    ctx.fillStyle = `rgba(${v},${v},${v + 2},0.55)`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // fine per-pixel grain on top
  const img = ctx.getImageData(0, 0, 256, 256);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rand() - 0.5) * 30;
    img.data[i] = clamp8(img.data[i] + n);
    img.data[i + 1] = clamp8(img.data[i + 1] + n);
    img.data[i + 2] = clamp8(img.data[i + 2] + n);
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** world-space planar UV scale for the verge/apron ground-detail map */
export const DETAIL_UV = 0.11;

/**
 * Shared greyscale ground detail (mottled clumps + speckle) for grass and
 * gravel. Kept near-neutral so the per-vertex colour sets the hue (green vs
 * tan) and this only adds the broken-up surface texture. Exported for the
 * apron + infield in scene.ts so all the off-track ground matches.
 */
export function makeGroundDetailTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  let seed = 4242;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  ctx.fillStyle = "#b4b4b4";
  ctx.fillRect(0, 0, 256, 256);
  // soft patches of lighter/darker ground
  for (let k = 0; k < 150; k++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const r = 7 + rand() * 28;
    const v = rand() < 0.5 ? 135 + rand() * 45 : 195 + rand() * 50;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${v},${v},${v},0.45)`);
    g.addColorStop(1, `rgba(${v},${v},${v},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // fine speckle / blades
  const img = ctx.getImageData(0, 0, 256, 256);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rand() - 0.5) * 50;
    img.data[i] = clamp8(img.data[i] + n);
    img.data[i + 1] = clamp8(img.data[i + 1] + n);
    img.data[i + 2] = clamp8(img.data[i + 2] + n);
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * The gravel/grass verge: the apron between the asphalt runoff and the wall.
 * Gravel traps (tan) line the outside of corners; grass (green) fills the rest.
 * Per-sample, per-side colouring comes straight from Track.vergeKind so the
 * surface you see is the surface the physics slows you on. Runs break at
 * figure-8 crossovers so a verge never paints across live road.
 */
function buildVerge(track: Track, disposables: { dispose(): void }[]) {
  const s = track.samples;
  const m = s.length;
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();

  for (const side of [1, -1]) {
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
        const w = side === 1 ? p.wn : p.wp;
        const inner = w + ASPHALT_RUNOFF;
        const outer = w + RUNOFF;
        // verge sits just below the asphalt lip so the road edge stays crisp
        const y = p.y + ROAD_Y - 0.004;
        const ix = p.x + p.nx * side * inner;
        const iz = p.z + p.nz * side * inner;
        const ox = p.x + p.nx * side * outer;
        const oz = p.z + p.nz * side * outer;
        pos.push(ix, y, iz, ox, y, oz);
        // world-planar UVs so the detail map flows continuously across the
        // little per-sample strips instead of seaming at every one
        uv.push(ix * DETAIL_UV, iz * DETAIL_UV, ox * DETAIL_UV, oz * DETAIL_UV);
        // gravel: warm tan; grass: muted green. Tones are deliberately dark +
        // desaturated to sit right under the sky IBL; the detail map adds the
        // broken-up surface so neither reads as a flat fill.
        const wob = 0.02 * Math.sin(wi * 0.5) + (0.015 * ((wi * 6271) % 11)) / 11;
        if (track.vergeKind(wi, side) === "gravel") {
          c.setRGB(0.5 + wob, 0.43 + wob, 0.32 + wob);
        } else {
          c.setRGB(0.22 + wob * 0.6, 0.4 + wob, 0.17 + wob * 0.6);
        }
        col.push(c.r, c.g, c.b, c.r, c.g, c.b);
        if (i > runStart) {
          const a = offset + (i - runStart - 1) * 2;
          idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
      runStart = -1;
    };
    for (let i = 0; i <= m; i++) {
      if (i < m && !track.overlap[i]) {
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
  // Standard so the gravel/grass verge takes the same outdoor sky fill as the
  // road it borders (see scene.environment) — keeps the surfaces coherent. The
  // shared detail map (tinted by the per-vertex tan/green) gives it real
  // granular surface instead of a flat colour.
  const detail = makeGroundDetailTexture();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: detail,
    roughness: 1,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  disposables.push(geo, mat, detail);
  return new THREE.Mesh(geo, mat);
}

/** continuous white boundary lines at the racing-surface edges */
function buildEdgeLines(track: Track, disposables: { dispose(): void }[]) {
  const s = track.samples;
  const m = s.length;
  const pos: number[] = [];
  const idx: number[] = [];

  for (const side of [1, -1]) {
    let prevDrawn = false;
    for (let i = 0; i <= m; i++) {
      const wrapped = i % m;
      if (track.overlap[wrapped]) {
        prevDrawn = false;
        continue;
      }
      const p = s[wrapped];
      const w = side === 1 ? p.wn : p.wp;
      const base = pos.length / 3;
      for (const o of [w - 0.45, w - 0.12]) {
        pos.push(
          p.x + p.nx * side * o,
          p.y + ROAD_Y + 0.008,
          p.z + p.nz * side * o,
        );
      }
      if (prevDrawn) {
        idx.push(base - 2, base - 1, base, base, base - 1, base + 1);
      }
      prevDrawn = true;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xdedede,
    side: THREE.DoubleSide,
  });
  disposables.push(geo, mat);
  return new THREE.Mesh(geo, mat);
}

/** along-track UV scale for the kerb stripe texture (repeat ≈ every 2 m) */
const KERB_U = 0.5;

/** red/white kerb stripes with baked-in grime + scuffing, tagged sRGB */
function makeKerbTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 16;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#c62c2c"; // racing red (1 m stripe)
  ctx.fillRect(0, 0, 32, 16);
  ctx.fillStyle = "#d7d7da"; // off-white (1 m stripe)
  ctx.fillRect(32, 0, 32, 16);
  // deterministic grime: scuff flecks + rubber pickup
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let k = 0; k < 150; k++) {
    const x = rand() * 64;
    const y = rand() * 16;
    ctx.fillStyle = `rgba(38,34,32,${0.04 + rand() * 0.13})`;
    ctx.fillRect(x, y, 1 + rand() * 2, 1 + rand() * 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function buildKerbs(track: Track, disposables: { dispose(): void }[]) {
  const s = track.samples;
  const m = s.length;
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  // kerb zones come from the track (shared with the physics) so the rumble
  // strip you see is exactly where the kerb grip kicks in
  const kerb = track.kerbZone;

  // raised profile: road edge -> crest at mid-kerb -> back down outside,
  // so kerbs read as 3D rumble strips instead of painted stripes
  const V = 3; // verts per sample
  for (const side of [1, -1]) {
    let run: number[] = [];
    const flush = () => {
      if (run.length < 2) {
        run = [];
        return;
      }
      const base = pos.length / 3;
      for (let r = 0; r < run.length; r++) {
        const i = run[r];
        const p = s[i];
        const w = side === 1 ? p.wn : p.wp;
        const ix = p.x + p.nx * side * w;
        const iz = p.z + p.nz * side * w;
        const mx = ix + p.nx * side * KERB_W * 0.45;
        const mz = iz + p.nz * side * KERB_W * 0.45;
        const ox = ix + p.nx * side * KERB_W;
        const oz = iz + p.nz * side * KERB_W;
        const y = p.y + ROAD_Y;
        pos.push(ix, y + 0.012, iz, mx, y + 0.085, mz, ox, y + 0.015, oz);
        // stripes run across the kerb (along u = track distance); v walks up
        // the raised profile inner-lip → crest → outer-lip
        const u = p.dist * KERB_U;
        uv.push(u, 0, u, 0.5, u, 1);
        // subtle profile shading; the texture supplies the red/white stripes
        col.push(0.95, 0.95, 0.95, 1, 1, 1, 0.82, 0.82, 0.82);
        if (r > 0) {
          const a = base + (r - 1) * V;
          for (const k of [0, 1]) {
            idx.push(a + k, a + k + 1, a + k + V, a + k + V, a + k + 1, a + k + V + 1);
          }
        }
      }
      run = [];
    };
    for (let i = 0; i < m; i++) {
      if (kerb[i]) run.push(i);
      else flush();
    }
    flush();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // textured red/white stripes + grime; slightly glossy so the painted kerb
  // catches a little sky sheen off the environment (wet-look rumble strip)
  const kerbTex = makeKerbTexture();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: kerbTex,
    roughness: 0.55,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  disposables.push(geo, mat, kerbTex);
  return new THREE.Mesh(geo, mat);
}

/**
 * Bridge structure for self-crossing overpasses (e.g. Suzuka). The upper deck's
 * road/verge/walls render normally (its borders are no longer suppressed — the
 * road below is metres lower, so nothing conflicts); this adds what a flat
 * crossing never needed: a solid deck thickness (edge fascia + soffit) so the
 * span reads as a structure instead of a floating ribbon, and support piers
 * dropping to the road passing underneath.
 */
function buildBridges(track: Track, disposables: { dispose(): void }[]) {
  const s = track.samples;
  const m = s.length;
  const group = new THREE.Group();
  const DECK = BRIDGE_DECK; // deck thickness, meters

  // Standard concrete so the bridge deck/piers sit in the same outdoor sky
  // lighting as everything else (see scene.environment); rough, near-matte.
  const concrete = new THREE.MeshStandardMaterial({
    color: 0x8b8f98,
    roughness: 0.9,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const pierMat = new THREE.MeshStandardMaterial({
    color: 0x6e7178,
    roughness: 0.9,
    metalness: 0,
  });
  disposables.push(concrete, pierMat);

  const pos: number[] = [];
  const idx: number[] = [];
  const pierGeos: THREE.BufferGeometry[] = [];

  // the road sample passing under upper-deck sample r (nearest non-bridge,
  // distant-in-lap sample), or -1 — used to place piers outside THAT road
  const lowerUnder = (r: number): number => {
    const p = s[r];
    let best = Infinity;
    let bi = -1;
    for (let k = 0; k < m; k++) {
      if (track.bridge[k]) continue;
      const lap = Math.min(Math.abs(k - r), m - Math.abs(k - r));
      if (lap < 100) continue;
      const dx = p.x - s[k].x;
      const dz = p.z - s[k].z;
      const d2 = dx * dx + dz * dz;
      if (d2 < best) {
        best = d2;
        bi = k;
      }
    }
    return best < 30 * 30 ? bi : -1;
  };

  // each contiguous run of upper-deck samples is one span
  let i = 0;
  while (i < m) {
    if (!track.bridge[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < m && track.bridge[j]) j++;

    // deck box: per sample, the two outer (wall-line) edges at the road top and
    // a deck-thickness below, knitted into right fascia + left fascia + soffit
    const base = pos.length / 3;
    for (let r = i; r < j; r++) {
      const p = s[r];
      const topY = p.y + ROAD_Y;
      const botY = topY - DECK;
      const wR = p.wn + RUNOFF;
      const wL = p.wp + RUNOFF;
      pos.push(p.x + p.nx * wR, topY, p.z + p.nz * wR); // 0 right top
      pos.push(p.x + p.nx * wR, botY, p.z + p.nz * wR); // 1 right bottom
      pos.push(p.x - p.nx * wL, botY, p.z - p.nz * wL); // 2 left bottom
      pos.push(p.x - p.nx * wL, topY, p.z - p.nz * wL); // 3 left top
    }
    for (let r = 0; r < j - i - 1; r++) {
      const c0 = base + r * 4;
      const c1 = base + (r + 1) * 4;
      idx.push(c0, c0 + 1, c1, c1, c0 + 1, c1 + 1); // right fascia
      idx.push(c0 + 3, c0 + 2, c1 + 3, c1 + 3, c0 + 2, c1 + 2); // left fascia
      idx.push(c0 + 1, c0 + 2, c1 + 1, c1 + 1, c0 + 2, c1 + 2); // soffit
    }

    // support piers, a few per span. They must clear the road passing
    // UNDERNEATH, so they're placed just outside THAT road's walls (along its
    // own normal) — the upper deck crosses at an angle, so its own edges can
    // still sit over the lower road.
    for (let r = i + 2; r < j - 1; r += 5) {
      const up = s[r];
      const li = lowerUnder(r);
      if (li < 0) continue;
      const lp = s[li];
      const botY = up.y + ROAD_Y - DECK;
      const downTo = lp.y + ROAD_Y;
      const top = botY + 0.3; // overlap up into the deck so there's no gap
      const h = Math.max(0.5, top - downTo);
      for (const side of [1, -1]) {
        const lw = (side === 1 ? lp.wn : lp.wp) + RUNOFF + 0.8;
        const px = lp.x + lp.nx * side * lw;
        const pz = lp.z + lp.nz * side * lw;
        const pg = new THREE.BoxGeometry(1.1, h, 1.1);
        pierGeos.push(pg);
        const pier = new THREE.Mesh(pg, pierMat);
        pier.position.set(px, downTo + h / 2, pz);
        group.add(pier);
      }
    }

    i = j;
  }

  if (pos.length > 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    disposables.push(geo);
    group.add(new THREE.Mesh(geo, concrete));
  }
  disposables.push(...pierGeos);
  return group;
}

/** along-track UV scale for the barrier texture (one panel-pair ≈ every 4 m) */
const BARRIER_U = 0.25;

/**
 * Trackside barrier panels: clean white panels alternating with red diagonal
 * hazard-stripe panels, a dark top rail + post seams, and a grimy ground line.
 * Drawn into a tile that repeats along the barrier (sRGB). Replaces the old
 * flat red/white blocks — this reads as a real circuit barrier once lit.
 */
function makeBarrierTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128; // 64px white panel + 64px striped panel ≈ 4 m
  canvas.height = 32;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#e2e2e6";
  ctx.fillRect(0, 0, 128, 32);
  // right panel: red diagonal hazard stripes
  ctx.save();
  ctx.beginPath();
  ctx.rect(64, 0, 64, 32);
  ctx.clip();
  ctx.fillStyle = "#cf3030";
  for (let x = 32; x < 168; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, -2);
    ctx.lineTo(x + 11, -2);
    ctx.lineTo(x + 11 - 36, 34);
    ctx.lineTo(x - 36, 34);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  // dark post seams between panels + at the tile edges
  ctx.fillStyle = "#34343a";
  ctx.fillRect(62, 0, 4, 32);
  ctx.fillRect(0, 0, 2, 32);
  ctx.fillRect(126, 0, 2, 32);
  // top rail cap
  ctx.fillStyle = "#2c2c31";
  ctx.fillRect(0, 0, 128, 3);
  // grimy ground-contact gradient along the bottom
  const grime = ctx.createLinearGradient(0, 23, 0, 32);
  grime.addColorStop(0, "rgba(48,44,40,0)");
  grime.addColorStop(1, "rgba(44,40,36,0.55)");
  ctx.fillStyle = grime;
  ctx.fillRect(0, 23, 128, 9);
  // speckled dirt
  let seed = 99;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let k = 0; k < 220; k++) {
    const x = rand() * 128;
    const y = rand() * 32;
    ctx.fillStyle = `rgba(28,26,24,${0.03 + rand() * 0.09})`;
    ctx.fillRect(x, y, 1 + rand() * 2, 1 + rand() * 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function buildWalls(track: Track, disposables: { dispose(): void }[]) {
  const s = track.samples;
  const m = s.length;
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const H = 1.6; // barrier height (visual mesh; collisions use track width)

  // ribbons in runs, broken where another lap section crosses (figure-8) —
  // a wall must never cut across drivable road
  for (const side of [1, -1]) {
    let runStart = -1;
    const flushAt = (end: number) => {
      if (runStart < 0 || end - runStart < 2) {
        runStart = -1;
        return;
      }
      const offset = pos.length / 3;
      for (let i = runStart; i < end; i++) {
        const p = s[i % m];
        const w = (side === 1 ? p.wn : p.wp) + RUNOFF;
        const x = p.x + p.nx * side * w;
        const z = p.z + p.nz * side * w;
        pos.push(x, p.y, z, x, p.y + H, z);
        const u = p.dist * BARRIER_U;
        uv.push(u, 0, u, 1); // v: 0 bottom (grime) → 1 top (rail)
        // neutral vertical gradient: a touch darker at the base grounds the
        // panel; the texture carries the white/red design, lighting does shading
        col.push(0.64, 0.64, 0.64, 1, 1, 1);
        if (i > runStart) {
          const a = offset + (i - runStart - 1) * 2;
          idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
      runStart = -1;
    };
    for (let i = 0; i <= m; i++) {
      if (i < m && !track.overlap[i]) {
        if (runStart < 0) runStart = i;
      } else {
        flushAt(i + (i === m && runStart >= 0 ? 1 : 0)); // close the loop seam
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals(); // Standard material needs normals to be lit
  // Lit (was unlit MeshBasicMaterial — the flat blocks were the scene's
  // weakest element). Now it sits in the sun + sky env like everything else.
  const barrierTex = makeBarrierTexture();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: barrierTex,
    roughness: 0.7,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  disposables.push(geo, mat, barrierTex);
  return new THREE.Mesh(geo, mat);
}

function buildStartLine(track: Track, disposables: { dispose(): void }[]) {
  const s0 = track.samples[0];
  const width = s0.wn + s0.wp + ASPHALT_RUNOFF * 2; // span the full paved surface

  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 32;
  const ctx = canvas.getContext("2d")!;
  const cell = 8;
  for (let y = 0; y < canvas.height / cell; y++) {
    for (let x = 0; x < canvas.width / cell; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? "#f2f2f2" : "#101010";
      ctx.fillRect(x * cell, y * cell, cell, cell);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);

  const geo = new THREE.PlaneGeometry(width, 4);
  const mat = new THREE.MeshBasicMaterial({ map: tex });
  disposables.push(geo, mat, tex);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  // in-plane angle so the strip's width axis lies along the track NORMAL
  // (across the road) for any start heading: phi = heading + PI. The old
  // `-heading` was a reflection — off by 2*heading, which painted the line
  // diagonally or even lengthwise on most circuits.
  mesh.rotation.z = Math.atan2(s0.tx, s0.tz) + Math.PI;
  // center the strip on the road (widths can be asymmetric)
  mesh.position.set(
    s0.x + s0.nx * (s0.wn - s0.wp) * 0.5,
    s0.y + ROAD_Y + 0.02,
    s0.z + s0.nz * (s0.wn - s0.wp) * 0.5,
  );
  return mesh;
}

/**
 * Painted starting-grid boxes behind the line — 12 slots in two staggered
 * columns, matching the spawn poses from Track.gridSlot().
 */
function buildGridSlots(track: Track, disposables: { dispose(): void }[]) {
  const pos: number[] = [];
  const idx: number[] = [];
  let Y = ROAD_Y + 0.006; // adjusted per slot to ride its road segment
  const LINE_W = 0.18; // painted line thickness
  const BOX_W = 2.6; // slot width
  const BOX_L = 4.6; // side-line length

  // one painted bar from (ax,az) to (bx,bz), `w` wide
  const bar = (ax: number, az: number, bx: number, bz: number, w: number) => {
    let px = bz - az;
    let pz = -(bx - ax);
    const l = Math.hypot(px, pz) || 1;
    px = (px / l) * w * 0.5;
    pz = (pz / l) * w * 0.5;
    const base = pos.length / 3;
    pos.push(
      ax + px, Y, az + pz,
      ax - px, Y, az - pz,
      bx + px, Y, bz + pz,
      bx - px, Y, bz - pz,
    );
    idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  };

  for (let slot = 0; slot < 12; slot++) {
    const g = track.gridSlot(slot);
    Y = track.samples[g.idx].y + ROAD_Y + 0.006;
    const fx = Math.sin(g.heading);
    const fz = Math.cos(g.heading);
    const lx = fz;
    const lz = -fx;
    // front bar sits ahead of the car's nose
    const frontX = g.x + fx * (BOX_L * 0.55);
    const frontZ = g.z + fz * (BOX_L * 0.55);
    bar(
      frontX + lx * (BOX_W / 2), frontZ + lz * (BOX_W / 2),
      frontX - lx * (BOX_W / 2), frontZ - lz * (BOX_W / 2),
      LINE_W,
    );
    // two side lines running back from the front bar
    for (const side of [1, -1]) {
      const sx = frontX + lx * side * (BOX_W / 2);
      const sz = frontZ + lz * side * (BOX_W / 2);
      bar(sx, sz, sx - fx * BOX_L, sz - fz * BOX_L, LINE_W);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xe6e6e6,
    side: THREE.DoubleSide,
  });
  disposables.push(geo, mat);
  return new THREE.Mesh(geo, mat);
}

/**
 * Trackside braking boards (150/100/50) before every braking-zone corner,
 * on the outside of the turn — reference points for drivers who race with
 * the assist line off, like the real thing.
 */
function buildBrakeMarkers(track: Track, disposables: { dispose(): void }[]) {
  const group = new THREE.Group();
  const s = track.samples;
  const m = s.length;

  // corner = sample whose grip-model speed ceiling is low enough to need
  // real braking on approach
  const slow = new Array<boolean>(m);
  for (let i = 0; i < m; i++) {
    const c = Math.abs(s[i].curv);
    let vMax = 999;
    if (c > DOWNFORCE * 1.05) {
      let v2 = GRIP_BASE / (c - DOWNFORCE);
      if (DOWNFORCE * v2 > DOWNFORCE_MAX) v2 = (GRIP_BASE + DOWNFORCE_MAX) / c;
      vMax = Math.sqrt(v2);
    }
    slow[i] = vMax < 58; // ~210 km/h
  }

  // zone starts, merging anything closer than ~90m into one zone
  const starts: number[] = [];
  for (let i = 0; i < m; i++) {
    if (slow[i] && !slow[(i - 1 + m) % m]) {
      const prev = starts.length ? starts[starts.length - 1] : -1e9;
      if (i - prev > 30) starts.push(i);
    }
  }

  const labels = ["50", "100", "150"];
  const textures = labels.map((t) => makeBoardTexture(t));
  textures.forEach((t) => disposables.push(t));
  const boardGeo = new THREE.PlaneGeometry(2.6, 1.8);
  const postGeo = new THREE.CylinderGeometry(0.07, 0.07, 1.8);
  const postMat = new THREE.MeshLambertMaterial({ color: 0x33333c });
  disposables.push(boardGeo, postGeo, postMat);
  const mats = textures.map((tex) => {
    const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
    disposables.push(mat);
    return mat;
  });

  const SPACING_M = track.length / m;
  for (const start of starts) {
    // boards go on the outside of the upcoming corner
    const apex = s[(start + 8) % m];
    const outside = Math.sign(apex.curv) || 1;
    for (let b = 0; b < labels.length; b++) {
      const back = Math.round((50 + b * 50) / SPACING_M);
      const i = (start - back + m) % m;
      const p = s[i];
      const w = (outside === 1 ? p.wn : p.wp) + RUNOFF - 0.6;
      const x = p.x + p.nx * outside * w;
      const z = p.z + p.nz * outside * w;
      const facing = Math.atan2(p.tx, p.tz) + Math.PI; // face oncoming cars

      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(x, p.y + 0.9, z);
      group.add(post);
      const board = new THREE.Mesh(boardGeo, mats[b]);
      board.position.set(x, p.y + 2.7, z);
      board.rotation.y = facing;
      group.add(board);
    }
  }
  return group;
}

function makeBoardTexture(label: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 176;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#f5f5f7";
  ctx.fillRect(0, 0, 256, 176);
  ctx.strokeStyle = "#101014";
  ctx.lineWidth = 14;
  ctx.strokeRect(0, 0, 256, 176);
  ctx.fillStyle = "#101014";
  ctx.font = "900 104px 'Segoe UI', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, 128, 96);
  return new THREE.CanvasTexture(canvas);
}

const LIGHT_OFF = 0x230a0a;
const LIGHT_RED = 0xff2014;
const LIGHT_GREEN = 0x2bee54;

function buildGantry(track: Track, disposables: { dispose(): void }[]) {
  const s0 = track.samples[0];
  const gantry = new THREE.Group();
  // the whole rig (poles, truss, light pods) is authored about ground 0, so
  // lifting the group rides it up to the start line's elevation
  gantry.position.y = s0.y;
  const heading = Math.atan2(s0.tx, s0.tz);
  const cxp = s0.x + s0.nx * ((s0.wn - s0.wp) * 0.5);
  const czp = s0.z + s0.nz * ((s0.wn - s0.wp) * 0.5);
  const span = s0.wn + s0.wp + RUNOFF * 2;

  const darkMat = new THREE.MeshLambertMaterial({ color: 0x23232b });
  const blackMat = new THREE.MeshLambertMaterial({ color: 0x0e0e12 });
  const poleGeo = new THREE.CylinderGeometry(0.16, 0.2, 6.7);
  const barGeo = new THREE.BoxGeometry(span + 2, 0.45, 0.45);
  const housingGeo = new THREE.BoxGeometry(7.6, 2.1, 0.55);
  const podGeo = new THREE.BoxGeometry(1.2, 1.9, 0.35);
  const bulbGeo = new THREE.CircleGeometry(0.31, 18);
  disposables.push(darkMat, blackMat, poleGeo, barGeo, housingGeo, podGeo, bulbGeo);

  // support posts outside the walls + truss bar over the track
  for (const side of [1, -1]) {
    const pole = new THREE.Mesh(poleGeo, darkMat);
    const w = (side === 1 ? s0.wn : s0.wp) + RUNOFF + 0.8;
    pole.position.set(s0.x + s0.nx * side * w, 3.35, s0.z + s0.nz * side * w);
    gantry.add(pole);
  }
  const bar = new THREE.Mesh(barGeo, darkMat);
  bar.position.set(cxp, 6.5, czp);
  bar.rotation.y = heading;
  gantry.add(bar);

  // light housing hanging under the bar, facing the grid
  const housing = new THREE.Mesh(housingGeo, darkMat);
  housing.position.set(cxp, 5.3, czp);
  housing.rotation.y = heading;
  gantry.add(housing);

  // glow sprite texture: soft radial falloff
  const glowCanvas = document.createElement("canvas");
  glowCanvas.width = glowCanvas.height = 64;
  const gctx = glowCanvas.getContext("2d")!;
  const grad = gctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, "rgba(255,255,255,0.9)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  gctx.fillStyle = grad;
  gctx.fillRect(0, 0, 64, 64);
  const glowTex = new THREE.CanvasTexture(glowCanvas);
  disposables.push(glowTex);

  // 5 pods x 2 bulbs, real F1 style; bulbs face back toward the grid
  const backX = Math.sin(heading);
  const backZ = Math.cos(heading);
  const columns: { bulbs: THREE.MeshBasicMaterial[]; glows: THREE.Sprite[] }[] = [];
  for (let i = 0; i < 5; i++) {
    const off = (i - 2) * 1.45;
    const px = cxp + s0.nx * off;
    const pz = czp + s0.nz * off;
    const pod = new THREE.Mesh(podGeo, blackMat);
    pod.position.set(px - backX * 0.18, 5.3, pz - backZ * 0.18);
    pod.rotation.y = heading;
    gantry.add(pod);

    const bulbs: THREE.MeshBasicMaterial[] = [];
    const glows: THREE.Sprite[] = [];
    for (const dy of [0.42, -0.42]) {
      const mat = new THREE.MeshBasicMaterial({
        color: LIGHT_OFF,
        side: THREE.DoubleSide,
      });
      disposables.push(mat);
      const bulb = new THREE.Mesh(bulbGeo, mat);
      bulb.position.set(px - backX * 0.4, 5.3 + dy, pz - backZ * 0.4);
      bulb.rotation.y = heading + Math.PI;
      gantry.add(bulb);
      bulbs.push(mat);

      const glowMat = new THREE.SpriteMaterial({
        map: glowTex,
        color: LIGHT_RED,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
      });
      disposables.push(glowMat);
      const glow = new THREE.Sprite(glowMat);
      glow.scale.setScalar(1.9);
      glow.position.set(px - backX * 0.6, 5.3 + dy, pz - backZ * 0.6);
      glow.visible = false;
      gantry.add(glow);
      glows.push(glow);
    }
    columns.push({ bulbs, glows });
  }

  const setStartLights = (lit: number, green: boolean) => {
    columns.forEach((colm, i) => {
      const on = green || i < lit;
      const color = green ? LIGHT_GREEN : on ? LIGHT_RED : LIGHT_OFF;
      for (const b of colm.bulbs) b.color.set(color);
      for (const gl of colm.glows) {
        gl.visible = on;
        (gl.material as THREE.SpriteMaterial).color.set(
          green ? LIGHT_GREEN : LIGHT_RED,
        );
      }
    });
  };

  return { gantry, setStartLights };
}
