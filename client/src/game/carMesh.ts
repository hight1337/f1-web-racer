import * as THREE from "three";
import { getShared, type WheelGeos } from "./car/parts";

export interface CarVisual {
  group: THREE.Group;
  /** front wheel pivots, for steering */
  frontPivots: THREE.Object3D[];
  /** all wheel meshes, for rolling */
  wheels: THREE.Mesh[];
  nameSprite: THREE.Sprite | null;
  dispose: () => void;
}

/**
 * Visual-only upscale: real F1 proportions read tiny against the track,
 * so cars render somewhat larger than their physics footprint.
 */
export const CAR_VISUAL_SCALE = 1.32;

/**
 * Modern F1 car modelled on the current Red Bull (RB20) silhouette.
 *
 * The whole car is one continuous lofted fuselage — a slim, low, pointed nose
 * that swells into the cockpit, rises into the airbox, then tapers in a
 * "coke-bottle" engine cover down to the tail. Sidepods are lofted volumes
 * blended into the flanks with a clear undercut, not floating capsules. On top:
 * a recessed cockpit, halo, a tucked-in helmet, and a low dorsal ridge. Front
 * and rear wings are multi-element, the nose floats above the front wing on
 * pylons, and the rear wing sits on a swan-neck over a black diffuser.
 *
 * +Z is forward (the game yaws the group about Y by the car heading). Wheels
 * are revolved about their local Y and laid flat with rotation.z = PI/2, so the
 * game can roll them with rotation.x and steer the front pivots about Y.
 *
 * Geometry + non-livery materials/textures are shared across all cars (see
 * car/parts getShared); only the body colour, accent and name label are
 * per-car.
 */
export function buildCarVisual(colorHex: string, name?: string): CarVisual {
  const s = getShared();
  const g = s.geo;
  const { carbon: carbonMat, tire: tireMat, rim: rimMat, band: bandMat } = s.mat;

  const group = new THREE.Group();
  group.scale.setScalar(CAR_VISUAL_SCALE);
  // yaw (heading) is the outer rotation, pitch (slope) the inner one, so the
  // car pitches about its own — already-yawed — left/right axis on hills
  group.rotation.order = "YXZ";
  // only the livery materials and the name label are per-car
  const disposables: { dispose(): void }[] = [];
  const color = new THREE.Color(colorHex);

  // Glossy automotive paint: a clear-coat over the team colour gives modern F1
  // bodywork its deep, wet sheen under the sky IBL.
  const bodyMat = new THREE.MeshPhysicalMaterial({
    color,
    metalness: 0.45,
    roughness: 0.34,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
  });
  // Contrasting livery accent (auto: white on a dark car, near-black on a light
  // one) — used for the hub nuts and the number roundel.
  const hubMat = new THREE.MeshStandardMaterial({
    color: accentColor(color),
    metalness: 0.6,
    roughness: 0.4,
  });
  disposables.push(bodyMat, hubMat);

  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };

  // ---- main fuselage: one continuous loft, nose -> cockpit -> engine cover --
  group.add(new THREE.Mesh(g.hull, bodyMat));

  // flat carbon floor / plank running the length of the car
  add(g.floor, carbonMat, 0, 0.1, -0.1);

  // ---- airbox: roll-hoop intake rising behind the driver's head ------------
  group.add(new THREE.Mesh(g.airbox, bodyMat));
  // dark intake aperture on the front face of the airbox
  add(g.intake, carbonMat, 0, 0.56, 0.33);

  // low dorsal ridge along the engine cover (subtle central spine)
  group.add(new THREE.Mesh(g.fin, bodyMat));

  // ---- sidepods: lofted volumes blended into the flanks, with undercut -----
  for (const side of [-1, 1]) {
    const pod = new THREE.Mesh(g.pod, bodyMat);
    pod.position.x = side * 0.5;
    pod.rotation.y = side * -0.05;
    group.add(pod);
    // dark sidepod inlet mouth on the leading face
    const inlet = add(g.podInlet, carbonMat, side * 0.62, 0.31, 0.62);
    inlet.rotation.y = side * -0.05;
  }

  // ---- cockpit, halo, helmet -----------------------------------------------
  // recessed dark cockpit opening on the deck
  add(g.tub, carbonMat, 0, 0.5, 0.46);
  // driver helmet, tucked low into the opening
  const helmet = add(g.helmet, carbonMat, 0, 0.56, 0.42);
  helmet.scale.set(1, 0.85, 1.1);
  // halo: a near-horizontal hoop encircling the cockpit, raised clear of the
  // deck so the opening (and the central pillar) actually reads
  const halo = new THREE.Mesh(g.halo, carbonMat);
  halo.rotation.x = Math.PI / 2 - 0.15; // lie flat, front edge raised a touch
  halo.position.set(0, 0.62, 0.42);
  group.add(halo);
  // central front pillar — the halo's signature "middle bar": a thick, nearly
  // vertical strut from the chassis up to the FRONT of the hoop, splitting the
  // opening into two
  const pillar = new THREE.Mesh(g.pillar, carbonMat);
  pillar.position.set(0, 0.53, 0.72);
  pillar.rotation.x = -0.1;
  group.add(pillar);
  // T-cam pod on a stalk above the airbox
  const stalk = add(g.stalk, carbonMat, 0, 0.74, 0.18);
  stalk.rotation.x = 0.1;
  add(g.tcam, carbonMat, 0, 0.81, 0.2);

  // mirrors on slim stalks beside the cockpit
  for (const side of [-1, 1]) {
    add(g.mirror, carbonMat, side * 0.42, 0.5, 0.66);
  }

  // ---- front wing: low, wide, four-element ---------------------------------
  const FWZ = 2.34;
  const fwMain = add(g.fwMain, bodyMat, 0, 0.06, FWZ);
  fwMain.rotation.x = -0.05;
  const fwFlap1 = add(g.fwFlap1, bodyMat, 0, 0.11, FWZ - 0.16);
  fwFlap1.rotation.x = -0.24;
  const fwFlap2 = add(g.fwFlap2, bodyMat, 0, 0.16, FWZ - 0.28);
  fwFlap2.rotation.x = -0.36;
  const fwFlap3 = add(g.fwFlap3, carbonMat, 0, 0.21, FWZ - 0.38);
  fwFlap3.rotation.x = -0.5;
  // upturned endplates at the tips
  for (const side of [-1, 1]) {
    const ep = add(g.fwEndplate, carbonMat, side * 0.98, 0.18, FWZ - 0.06);
    ep.rotation.z = side * 0.12;
  }
  // twin pylons floating the nose above the wing
  for (const side of [-1, 1]) {
    add(g.fwPylon, carbonMat, side * 0.11, 0.16, FWZ + 0.06);
  }

  // ---- rear end: wing on a swan-neck over a black diffuser -----------------
  // dominant diffuser block + angled expansion ramp
  add(g.diffuser, carbonMat, 0, 0.2, -1.95);
  const ramp = add(g.ramp, carbonMat, 0, 0.36, -2.0);
  ramp.rotation.x = 0.5;
  // diffuser strakes (thin vertical fences)
  for (const sx of [-0.45, -0.15, 0.15, 0.45]) {
    add(g.strake, carbonMat, sx, 0.24, -1.98);
  }
  // beam wing tucked just above the diffuser
  const beam = add(g.beam, carbonMat, 0, 0.5, -2.02);
  beam.rotation.x = 0.32;
  // high main wing + DRS flap spanning thin vertical endplates
  const rwMain = add(g.rwMain, bodyMat, 0, 0.94, -1.98);
  rwMain.rotation.x = 0.2;
  const rwFlap = add(g.rwFlap, carbonMat, 0, 1.08, -2.08);
  rwFlap.rotation.x = 0.42;
  for (const side of [-1, 1]) {
    add(g.rwEndplate, carbonMat, side * 0.66, 0.86, -2.0);
  }
  // swan-neck central pylon from the engine cover up to the wing underside
  const swan = add(g.swan, carbonMat, 0, 0.68, -1.86);
  swan.rotation.x = -0.22;
  // rain light on the diffuser centreline
  add(g.rain, s.mat.rain, 0, 0.34, -2.2);
  // single exhaust tailpipe below the beam wing
  const exhaust = new THREE.Mesh(g.exhaust, rimMat);
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0, 0.46, -2.02);
  group.add(exhaust);

  // ---- Red Bull-style yellow flash over the nose ---------------------------
  add(g.yellowFlash, s.mat.yellow, 0, 0.27, 1.9);

  // ---- wheels: big, wide, dark covers, yellow sidewall band ----------------
  const wheels: THREE.Mesh[] = [];
  const frontPivots: THREE.Object3D[] = [];

  const wheelAt = (parts: WheelGeos, x: number, z: number, r: number, w: number, steerable: boolean) => {
    const hw = w / 2;
    const wheel = new THREE.Mesh(parts.tire, tireMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.add(new THREE.Mesh(parts.rim, rimMat));
    // wheel-cover face + yellow sidewall band on each side (tire axis = local Y)
    for (const sgn of [1, -1]) {
      const disc = new THREE.Mesh(parts.disc, rimMat);
      disc.position.y = sgn * (w / 2 + 0.005);
      disc.rotation.x = sgn < 0 ? Math.PI / 2 : -Math.PI / 2;
      wheel.add(disc);
      const band = new THREE.Mesh(parts.band, bandMat);
      band.position.y = sgn * hw; // flush on the flat sidewall face (polygonOffset handles z-fight)
      band.rotation.x = sgn < 0 ? Math.PI / 2 : -Math.PI / 2; // lie flat on the face, normal pointing outward
      wheel.add(band);
    }
    wheel.add(new THREE.Mesh(parts.hub, hubMat)); // accent locking nut
    wheels.push(wheel);
    if (steerable) {
      const pivot = new THREE.Object3D();
      pivot.position.set(x, r, z);
      pivot.add(wheel);
      group.add(pivot);
      frontPivots.push(pivot);
    } else {
      wheel.position.set(x, r, z);
      group.add(wheel);
    }
  };
  // F1 tires: rears wider than fronts, near-equal diameter
  wheelAt(g.frontWheel, -0.78, 1.5, 0.38, 0.4, true);
  wheelAt(g.frontWheel, 0.78, 1.5, 0.38, 0.4, true);
  wheelAt(g.rearWheel, -0.82, -1.45, 0.4, 0.52, false);
  wheelAt(g.rearWheel, 0.82, -1.45, 0.4, 0.52, false);

  // slim suspension wishbones linking the wheels to the body
  for (const [x, z] of [
    [-0.5, 1.5],
    [0.5, 1.5],
    [-0.5, -1.45],
    [0.5, -1.45],
  ] as const) {
    const arm = new THREE.Mesh(g.arm, carbonMat);
    arm.position.set(x, 0.32, z);
    arm.rotation.z = x > 0 ? -0.08 : 0.08;
    group.add(arm);
  }

  // floating name label for remote cars
  let nameSprite: THREE.Sprite | null = null;
  if (name) {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext("2d")!;
    ctx.font = "bold 34px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(10,10,16,0.65)";
    const tw = Math.min(240, ctx.measureText(name).width + 28);
    ctx.beginPath();
    ctx.roundRect(128 - tw / 2, 8, tw, 48, 10);
    ctx.fill();
    ctx.fillStyle = colorHex;
    ctx.fillText(name, 128, 34);
    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false });
    disposables.push(tex, mat);
    nameSprite = new THREE.Sprite(mat);
    nameSprite.scale.set(4.4, 1.1, 1);
    nameSprite.position.set(0, 2.2, 0);
    group.add(nameSprite);
  }

  // Every solid part of the car both CASTS the sun's shadow (onto the road and
  // onto rival cars) and RECEIVES it (so it darkens under a grandstand/tree and
  // self-shadows for depth). The name label is a Sprite, not a Mesh, so it's
  // skipped automatically.
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });

  // No sponsor logos or numbers — the car wears a clean, plain team colour.

  return {
    group,
    frontPivots,
    wheels,
    nameSprite,
    // only the per-car livery materials + name label are owned here; the shared
    // geometries/materials/textures live for the session and are never disposed
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}

/** a contrasting livery accent: white on a dark car, near-black on a light one */
function accentColor(c: THREE.Color): number {
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return lum < 0.5 ? 0xf0f0f4 : 0x18181e;
}
