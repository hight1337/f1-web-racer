import * as THREE from "three";
import { makeTireTexture, makeTurbineTexture } from "./textures";

export type Station = [
  z: number,
  halfWidth: number,
  halfHeight: number,
  centerY: number,
];

// ---- car body cross-sections (constant: identical for every car) ----------
// station = [z, halfWidth, halfHeight, centerY]. Slim pointed nose, swelling
// body around the cockpit, then a coke-bottle taper into the tail.
const HULL: Station[] = [
  [2.42, 0.06, 0.05, 0.22], // nose tip: low and slim
  [2.05, 0.09, 0.07, 0.24],
  [1.7, 0.14, 0.1, 0.27], // chassis growing ahead of the front axle
  [1.2, 0.23, 0.14, 0.3],
  [0.78, 0.33, 0.17, 0.33], // front bulkhead / dash
  [0.35, 0.4, 0.18, 0.35], // cockpit sides
  [0.0, 0.42, 0.19, 0.36], // widest, behind the driver
  [-0.4, 0.4, 0.19, 0.36],
  [-0.9, 0.33, 0.17, 0.35], // coke-bottle waist
  [-1.35, 0.22, 0.13, 0.34],
  [-1.72, 0.11, 0.09, 0.33],
  [-1.98, 0.05, 0.05, 0.32], // tail behind the diffuser
];
const AIRBOX: Station[] = [
  [0.32, 0.11, 0.1, 0.54], // intake mouth (just behind the halo)
  [0.1, 0.14, 0.13, 0.58],
  [-0.18, 0.13, 0.13, 0.58], // peak of the airbox
  [-0.6, 0.1, 0.1, 0.52], // blends down into the engine cover
];
const FIN: Station[] = [
  [-0.1, 0.03, 0.09, 0.6],
  [-0.6, 0.03, 0.1, 0.53],
  [-1.1, 0.025, 0.08, 0.45],
  [-1.55, 0.02, 0.05, 0.38],
  [-1.82, 0.015, 0.03, 0.35],
];
// sidepods: built centred, then placed at each flank with a little toe-in
const POD: Station[] = [
  [0.66, 0.16, 0.14, 0.31], // tall inlet at the front
  [0.3, 0.22, 0.15, 0.31], // widest
  [-0.2, 0.21, 0.13, 0.31],
  [-0.7, 0.15, 0.1, 0.3], // ramping down and in
  [-1.15, 0.07, 0.06, 0.29], // tapers to nothing
];

/** the five geometries that make up one wheel, for a given radius + width */
export interface WheelGeos {
  tire: THREE.LatheGeometry;
  rim: THREE.CylinderGeometry;
  disc: THREE.CircleGeometry;
  hub: THREE.CylinderGeometry;
  band: THREE.RingGeometry;
}

/**
 * Color-independent car resources — geometries plus every material and texture
 * that does NOT depend on the livery colour. These are identical for all cars,
 * so (like the session sky env map) they're built once on first use and reused
 * by every car. They're never disposed: they live for the page, and rebuilding
 * a full car's worth of geometry + canvas textures per car wasted GPU memory
 * and hitched on every join.
 */
export interface SharedParts {
  geo: {
    hull: THREE.BufferGeometry;
    airbox: THREE.BufferGeometry;
    fin: THREE.BufferGeometry;
    pod: THREE.BufferGeometry;
    floor: THREE.BoxGeometry;
    intake: THREE.BoxGeometry;
    podInlet: THREE.BoxGeometry;
    tub: THREE.BoxGeometry;
    helmet: THREE.SphereGeometry;
    halo: THREE.TorusGeometry;
    pillar: THREE.CylinderGeometry;
    stalk: THREE.BoxGeometry;
    tcam: THREE.BoxGeometry;
    mirror: THREE.BoxGeometry;
    fwMain: THREE.BoxGeometry;
    fwFlap1: THREE.BoxGeometry;
    fwFlap2: THREE.BoxGeometry;
    fwFlap3: THREE.BoxGeometry;
    fwEndplate: THREE.BoxGeometry;
    fwPylon: THREE.BoxGeometry;
    diffuser: THREE.BoxGeometry;
    ramp: THREE.BoxGeometry;
    strake: THREE.BoxGeometry;
    beam: THREE.BoxGeometry;
    rwMain: THREE.BoxGeometry;
    rwFlap: THREE.BoxGeometry;
    rwEndplate: THREE.BoxGeometry;
    swan: THREE.BoxGeometry;
    rain: THREE.BoxGeometry;
    exhaust: THREE.CylinderGeometry;
    yellowFlash: THREE.BoxGeometry;
    arm: THREE.BoxGeometry;
    frontWheel: WheelGeos;
    rearWheel: WheelGeos;
  };
  mat: {
    carbon: THREE.MeshStandardMaterial;
    tire: THREE.MeshStandardMaterial;
    rim: THREE.MeshStandardMaterial;
    band: THREE.MeshStandardMaterial;
    yellow: THREE.MeshPhysicalMaterial;
    rain: THREE.MeshBasicMaterial;
  };
}

let shared: SharedParts | null = null;

function wheelGeos(r: number, w: number): WheelGeos {
  // rounded tire profile (lathe revolved about the wheel axis): rounded
  // shoulders + a slight tread crown read as a real tire, not a hard cylinder
  const hw = w / 2;
  const rimR = r * 0.5;
  const profile = [
    new THREE.Vector2(rimR, -hw),
    new THREE.Vector2(r * 0.84, -hw),
    new THREE.Vector2(r * 0.99, -hw * 0.72),
    new THREE.Vector2(r, -hw * 0.4),
    new THREE.Vector2(r * 1.005, 0),
    new THREE.Vector2(r, hw * 0.4),
    new THREE.Vector2(r * 0.99, hw * 0.72),
    new THREE.Vector2(r * 0.84, hw),
    new THREE.Vector2(rimR, hw),
  ];
  return {
    tire: new THREE.LatheGeometry(profile, 30),
    rim: new THREE.CylinderGeometry(rimR, rimR, w - 0.02, 20),
    disc: new THREE.CircleGeometry(r * 0.5, 24), // turbine cover face
    hub: new THREE.CylinderGeometry(r * 0.13, r * 0.13, w + 0.06, 10),
    band: new THREE.RingGeometry(r * 0.6, r * 0.7, 32), // flat compound stripe
  };
}

/** lazily build (once) and return the shared, color-independent car parts */
export function getShared(): SharedParts {
  if (shared) return shared;
  // satin carbon for floor, wings, halo, diffuser and cockpit internals
  const carbon = new THREE.MeshStandardMaterial({
    color: 0x121216,
    metalness: 0.2,
    roughness: 0.5,
  });
  const tireTex = makeTireTexture();
  const tire = new THREE.MeshStandardMaterial({
    color: 0x141417,
    roughness: 0.7, // warm slick has a faint sheen, not dead matte
    map: tireTex, // circumferential grooves so the tire reads, not a flat ring
  });
  // dark gunmetal aero wheel cover (modern F1 covers are solid, not spoked);
  // the turbine texture gives the cover face its machined look
  const rimTex = makeTurbineTexture();
  const rim = new THREE.MeshStandardMaterial({
    color: 0x33363d,
    metalness: 0.85,
    roughness: 0.3,
    map: rimTex,
  });
  // Pirelli soft-compound sidewall band: flat red stripe painted on the rubber.
  // polygonOffset lets it sit flush on the sidewall face without z-fighting, so
  // it reads as paint, not a raised ring.
  const band = new THREE.MeshStandardMaterial({
    color: 0xd81f2a,
    roughness: 0.55,
    metalness: 0.1,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  // Red Bull livery yellow (nose flash) — same on every car
  const yellow = new THREE.MeshPhysicalMaterial({
    color: 0xffc500,
    metalness: 0.3,
    roughness: 0.4,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
  });
  const rain = new THREE.MeshBasicMaterial({ color: 0xff2222 });

  shared = {
    geo: {
      hull: loftGeometry(HULL),
      airbox: loftGeometry(AIRBOX),
      fin: loftGeometry(FIN),
      pod: loftGeometry(POD),
      floor: new THREE.BoxGeometry(1.7, 0.05, 3.5),
      intake: new THREE.BoxGeometry(0.14, 0.13, 0.05),
      podInlet: new THREE.BoxGeometry(0.05, 0.18, 0.16),
      tub: new THREE.BoxGeometry(0.4, 0.12, 0.62),
      helmet: new THREE.SphereGeometry(0.13, 16, 12),
      halo: new THREE.TorusGeometry(0.3, 0.035, 10, 28),
      pillar: new THREE.CylinderGeometry(0.032, 0.045, 0.3, 8),
      stalk: new THREE.BoxGeometry(0.035, 0.1, 0.035),
      tcam: new THREE.BoxGeometry(0.15, 0.06, 0.09),
      mirror: new THREE.BoxGeometry(0.13, 0.06, 0.05),
      fwMain: new THREE.BoxGeometry(1.95, 0.035, 0.46),
      fwFlap1: new THREE.BoxGeometry(1.9, 0.03, 0.26),
      fwFlap2: new THREE.BoxGeometry(1.84, 0.028, 0.2),
      fwFlap3: new THREE.BoxGeometry(1.78, 0.026, 0.16),
      fwEndplate: new THREE.BoxGeometry(0.04, 0.34, 0.62),
      fwPylon: new THREE.BoxGeometry(0.05, 0.2, 0.08),
      diffuser: new THREE.BoxGeometry(1.35, 0.22, 0.55),
      ramp: new THREE.BoxGeometry(1.3, 0.05, 0.5),
      strake: new THREE.BoxGeometry(0.02, 0.18, 0.46),
      beam: new THREE.BoxGeometry(0.95, 0.04, 0.22),
      rwMain: new THREE.BoxGeometry(1.3, 0.05, 0.42),
      rwFlap: new THREE.BoxGeometry(1.3, 0.04, 0.3),
      rwEndplate: new THREE.BoxGeometry(0.03, 0.54, 0.66),
      swan: new THREE.BoxGeometry(0.07, 0.5, 0.1),
      rain: new THREE.BoxGeometry(0.08, 0.13, 0.04),
      exhaust: new THREE.CylinderGeometry(0.055, 0.06, 0.22, 10),
      yellowFlash: new THREE.BoxGeometry(0.13, 0.05, 0.85),
      arm: new THREE.BoxGeometry(0.5, 0.025, 0.07),
      frontWheel: wheelGeos(0.38, 0.4),
      rearWheel: wheelGeos(0.4, 0.52),
    },
    mat: { carbon, tire, rim, band, yellow, rain },
  };
  return shared;
}

/**
 * Sweep smooth superellipse cross-sections along Z into a fuselage with
 * averaged normals — reads as sculpted bodywork, not boxes. Teardrop profile:
 * rounded top, flatter wider bottom.
 */
function loftGeometry(stations: Station[]): THREE.BufferGeometry {
  const RADIAL = 16;
  const pos: number[] = [];
  const idx: number[] = [];

  for (const [z, w, h, cy] of stations) {
    for (let r = 0; r < RADIAL; r++) {
      const t = (r / RADIAL) * Math.PI * 2;
      const cx = Math.cos(t);
      const sy = Math.sin(t);
      const px = w * Math.sign(cx) * Math.pow(Math.abs(cx), 0.7);
      const py = cy + h * Math.sign(sy) * Math.pow(Math.abs(sy), sy > 0 ? 0.85 : 0.55);
      pos.push(px, py, z);
    }
  }
  const rings = stations.length;
  for (let s = 0; s < rings - 1; s++) {
    for (let r = 0; r < RADIAL; r++) {
      const a = s * RADIAL + r;
      const b = s * RADIAL + ((r + 1) % RADIAL);
      const c = (s + 1) * RADIAL + r;
      const d = (s + 1) * RADIAL + ((r + 1) % RADIAL);
      idx.push(a, c, b, b, c, d);
    }
  }
  // cap both ends with fans
  const noseCenter = pos.length / 3;
  pos.push(0, stations[0][3], stations[0][0] + 0.02);
  for (let r = 0; r < RADIAL; r++) {
    idx.push(noseCenter, r, (r + 1) % RADIAL);
  }
  const tailCenter = pos.length / 3;
  const last = stations.length - 1;
  pos.push(0, stations[last][3], stations[last][0] - 0.02);
  for (let r = 0; r < RADIAL; r++) {
    const base = last * RADIAL;
    idx.push(tailCenter, base + ((r + 1) % RADIAL), base + r);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}
