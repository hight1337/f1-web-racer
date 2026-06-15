import * as THREE from "three";
import { BRIDGE_DECK, ROAD_Y, RUNOFF, Track } from "../track";

type Disposables = { dispose(): void }[];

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

export function buildWalls(track: Track, disposables: Disposables) {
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

/**
 * Bridge structure for self-crossing overpasses (e.g. Suzuka). The upper deck's
 * road/verge/walls render normally (its borders are no longer suppressed — the
 * road below is metres lower, so nothing conflicts); this adds what a flat
 * crossing never needed: a solid deck thickness (edge fascia + soffit) so the
 * span reads as a structure instead of a floating ribbon, and support piers
 * dropping to the road passing underneath.
 */
export function buildBridges(track: Track, disposables: Disposables) {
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
