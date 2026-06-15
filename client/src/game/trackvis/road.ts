import * as THREE from "three";
import { ASPHALT_RUNOFF, KERB_W, ROAD_Y, RUNOFF, Track } from "../track";
import { clamp8, DETAIL_UV, makeGroundDetailTexture } from "./textures";

type Disposables = { dispose(): void }[];

export function buildRoad(track: Track, disposables: Disposables) {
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

/**
 * The gravel/grass verge: the apron between the asphalt runoff and the wall.
 * Gravel traps (tan) line the outside of corners; grass (green) fills the rest.
 * Per-sample, per-side colouring comes straight from Track.vergeKind so the
 * surface you see is the surface the physics slows you on. Runs break at
 * figure-8 crossovers so a verge never paints across live road.
 */
export function buildVerge(track: Track, disposables: Disposables) {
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
export function buildEdgeLines(track: Track, disposables: Disposables) {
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

export function buildKerbs(track: Track, disposables: Disposables) {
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
