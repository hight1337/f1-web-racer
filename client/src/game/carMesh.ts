import * as THREE from "three";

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

type Station = [z: number, halfWidth: number, halfHeight: number, centerY: number];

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
 */
export function buildCarVisual(colorHex: string, name?: string): CarVisual {
  const group = new THREE.Group();
  group.scale.setScalar(CAR_VISUAL_SCALE);
  // yaw (heading) is the outer rotation, pitch (slope) the inner one, so the
  // car pitches about its own — already-yawed — left/right axis on hills
  group.rotation.order = "YXZ";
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
  const accent = accentColor(color);
  const hubMat = new THREE.MeshStandardMaterial({
    color: accent,
    metalness: 0.6,
    roughness: 0.4,
  });
  // satin carbon for floor, wings, halo, diffuser and cockpit internals
  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x121216,
    metalness: 0.2,
    roughness: 0.5,
  });
  const tireTex = makeTireTexture();
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x141417,
    roughness: 0.7, // warm slick has a faint sheen, not dead matte
    map: tireTex, // circumferential grooves so the tire reads, not a flat ring
  });
  // dark gunmetal aero wheel cover (modern F1 covers are solid, not spoked);
  // the turbine texture gives the cover face its machined look
  const rimTex = makeTurbineTexture();
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x33363d,
    metalness: 0.85,
    roughness: 0.3,
    map: rimTex,
  });
  // Pirelli soft-compound sidewall band: flat red stripe painted on the rubber.
  // polygonOffset lets it sit flush on the sidewall face without z-fighting, so
  // it reads as paint, not a raised ring.
  const bandMat = new THREE.MeshStandardMaterial({
    color: 0xd81f2a,
    roughness: 0.55,
    metalness: 0.1,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  // Red Bull livery yellow (nose flash)
  const yellowMat = new THREE.MeshPhysicalMaterial({
    color: 0xffc500,
    metalness: 0.3,
    roughness: 0.4,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
  });
  disposables.push(bodyMat, hubMat, carbonMat, tireMat, tireTex, rimMat, rimTex, bandMat, yellowMat);

  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };

  // ---- main fuselage: one continuous loft, nose -> cockpit -> engine cover --
  // station = [z, halfWidth, halfHeight, centerY]. Slim pointed nose, swelling
  // body around the cockpit, then a coke-bottle taper into the tail.
  const hull: Station[] = [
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
  group.add(loftBody(hull, bodyMat, disposables));

  // flat carbon floor / plank running the length of the car
  add(new THREE.BoxGeometry(1.7, 0.05, 3.5), carbonMat, 0, 0.1, -0.1);

  // ---- airbox: roll-hoop intake rising behind the driver's head ------------
  const airbox: Station[] = [
    [0.32, 0.11, 0.1, 0.54], // intake mouth (just behind the halo)
    [0.1, 0.14, 0.13, 0.58],
    [-0.18, 0.13, 0.13, 0.58], // peak of the airbox
    [-0.6, 0.1, 0.1, 0.52], // blends down into the engine cover
  ];
  group.add(loftBody(airbox, bodyMat, disposables));
  // dark intake aperture on the front face of the airbox
  add(new THREE.BoxGeometry(0.14, 0.13, 0.05), carbonMat, 0, 0.56, 0.33);

  // low dorsal ridge along the engine cover (subtle central spine)
  const fin: Station[] = [
    [-0.1, 0.03, 0.09, 0.6],
    [-0.6, 0.03, 0.1, 0.53],
    [-1.1, 0.025, 0.08, 0.45],
    [-1.55, 0.02, 0.05, 0.38],
    [-1.82, 0.015, 0.03, 0.35],
  ];
  group.add(loftBody(fin, bodyMat, disposables));

  // ---- sidepods: lofted volumes blended into the flanks, with undercut -----
  // built centred, then placed at each flank with a little toe-in
  const podStations: Station[] = [
    [0.66, 0.16, 0.14, 0.31], // tall inlet at the front
    [0.3, 0.22, 0.15, 0.31], // widest
    [-0.2, 0.21, 0.13, 0.31],
    [-0.7, 0.15, 0.1, 0.3], // ramping down and in
    [-1.15, 0.07, 0.06, 0.29], // tapers to nothing
  ];
  for (const side of [-1, 1]) {
    const pod = loftBody(podStations, bodyMat, disposables);
    pod.position.x = side * 0.5;
    pod.rotation.y = side * -0.05;
    group.add(pod);
    // dark sidepod inlet mouth on the leading face
    const inlet = add(new THREE.BoxGeometry(0.05, 0.18, 0.16), carbonMat, side * 0.62, 0.31, 0.62);
    inlet.rotation.y = side * -0.05;
  }

  // ---- cockpit, halo, helmet -----------------------------------------------
  // recessed dark cockpit opening on the deck
  const tub = add(new THREE.BoxGeometry(0.4, 0.12, 0.62), carbonMat, 0, 0.5, 0.46);
  tub.scale.z = 1;
  // driver helmet, tucked low into the opening
  const helmet = add(new THREE.SphereGeometry(0.13, 16, 12), carbonMat, 0, 0.56, 0.42);
  helmet.scale.set(1, 0.85, 1.1);
  // halo: a near-horizontal hoop encircling the cockpit, raised clear of the
  // deck so the opening (and the central pillar) actually reads
  const haloGeo = new THREE.TorusGeometry(0.3, 0.035, 10, 28);
  disposables.push(haloGeo);
  const halo = new THREE.Mesh(haloGeo, carbonMat);
  halo.rotation.x = Math.PI / 2 - 0.15; // lie flat, front edge raised a touch
  halo.position.set(0, 0.62, 0.42);
  group.add(halo);
  // central front pillar — the halo's signature "middle bar": a thick, nearly
  // vertical strut from the chassis up to the FRONT of the hoop, splitting the
  // opening into two
  const pillarGeo = new THREE.CylinderGeometry(0.032, 0.045, 0.3, 8);
  disposables.push(pillarGeo);
  const pillar = new THREE.Mesh(pillarGeo, carbonMat);
  pillar.position.set(0, 0.53, 0.72);
  pillar.rotation.x = -0.1;
  group.add(pillar);
  // T-cam pod on a stalk above the airbox
  const stalk = add(new THREE.BoxGeometry(0.035, 0.1, 0.035), carbonMat, 0, 0.74, 0.18);
  stalk.rotation.x = 0.1;
  add(new THREE.BoxGeometry(0.15, 0.06, 0.09), carbonMat, 0, 0.81, 0.2);

  // mirrors on slim stalks beside the cockpit
  for (const side of [-1, 1]) {
    add(new THREE.BoxGeometry(0.13, 0.06, 0.05), carbonMat, side * 0.42, 0.5, 0.66);
  }

  // ---- front wing: low, wide, four-element ---------------------------------
  const FWZ = 2.34;
  const fwMain = add(new THREE.BoxGeometry(1.95, 0.035, 0.46), bodyMat, 0, 0.06, FWZ);
  fwMain.rotation.x = -0.05;
  const fwFlap1 = add(new THREE.BoxGeometry(1.9, 0.03, 0.26), bodyMat, 0, 0.11, FWZ - 0.16);
  fwFlap1.rotation.x = -0.24;
  const fwFlap2 = add(new THREE.BoxGeometry(1.84, 0.028, 0.2), bodyMat, 0, 0.16, FWZ - 0.28);
  fwFlap2.rotation.x = -0.36;
  const fwFlap3 = add(new THREE.BoxGeometry(1.78, 0.026, 0.16), carbonMat, 0, 0.21, FWZ - 0.38);
  fwFlap3.rotation.x = -0.5;
  // upturned endplates at the tips
  for (const side of [-1, 1]) {
    const ep = add(new THREE.BoxGeometry(0.04, 0.34, 0.62), carbonMat, side * 0.98, 0.18, FWZ - 0.06);
    ep.rotation.z = side * 0.12;
  }
  // twin pylons floating the nose above the wing
  for (const side of [-1, 1]) {
    add(new THREE.BoxGeometry(0.05, 0.2, 0.08), carbonMat, side * 0.11, 0.16, FWZ + 0.06);
  }

  // ---- rear end: wing on a swan-neck over a black diffuser -----------------
  // dominant diffuser block + angled expansion ramp
  add(new THREE.BoxGeometry(1.35, 0.22, 0.55), carbonMat, 0, 0.2, -1.95);
  const ramp = add(new THREE.BoxGeometry(1.3, 0.05, 0.5), carbonMat, 0, 0.36, -2.0);
  ramp.rotation.x = 0.5;
  // diffuser strakes (thin vertical fences)
  for (const sx of [-0.45, -0.15, 0.15, 0.45]) {
    add(new THREE.BoxGeometry(0.02, 0.18, 0.46), carbonMat, sx, 0.24, -1.98);
  }
  // beam wing tucked just above the diffuser
  const beam = add(new THREE.BoxGeometry(0.95, 0.04, 0.22), carbonMat, 0, 0.5, -2.02);
  beam.rotation.x = 0.32;
  // high main wing + DRS flap spanning thin vertical endplates
  const rwMain = add(new THREE.BoxGeometry(1.3, 0.05, 0.42), bodyMat, 0, 0.94, -1.98);
  rwMain.rotation.x = 0.2;
  const rwFlap = add(new THREE.BoxGeometry(1.3, 0.04, 0.3), carbonMat, 0, 1.08, -2.08);
  rwFlap.rotation.x = 0.42;
  for (const side of [-1, 1]) {
    add(new THREE.BoxGeometry(0.03, 0.54, 0.66), carbonMat, side * 0.66, 0.86, -2.0);
  }
  // swan-neck central pylon from the engine cover up to the wing underside
  const swan = add(new THREE.BoxGeometry(0.07, 0.5, 0.1), carbonMat, 0, 0.68, -1.86);
  swan.rotation.x = -0.22;
  // rain light on the diffuser centreline
  const rainMat = new THREE.MeshBasicMaterial({ color: 0xff2222 });
  disposables.push(rainMat);
  add(new THREE.BoxGeometry(0.08, 0.13, 0.04), rainMat, 0, 0.34, -2.2);
  // single exhaust tailpipe below the beam wing
  const exGeo = new THREE.CylinderGeometry(0.055, 0.06, 0.22, 10);
  disposables.push(exGeo);
  const exhaust = new THREE.Mesh(exGeo, rimMat);
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0, 0.46, -2.02);
  group.add(exhaust);

  // ---- Red Bull-style yellow flash over the nose ---------------------------
  add(new THREE.BoxGeometry(0.13, 0.05, 0.85), yellowMat, 0, 0.27, 1.9);

  // ---- wheels: big, wide, dark covers, yellow sidewall band ----------------
  const wheels: THREE.Mesh[] = [];
  const frontPivots: THREE.Object3D[] = [];

  const wheelAt = (x: number, z: number, r: number, w: number, steerable: boolean) => {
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
    const tireGeo = new THREE.LatheGeometry(profile, 30);
    const rimGeo = new THREE.CylinderGeometry(rimR, rimR, w - 0.02, 20);
    const discGeo = new THREE.CircleGeometry(r * 0.5, 24); // turbine cover face
    const hubGeo = new THREE.CylinderGeometry(r * 0.13, r * 0.13, w + 0.06, 10);
    const bandGeo = new THREE.RingGeometry(r * 0.6, r * 0.7, 32); // flat compound stripe, painted on the sidewall (no bulge)
    disposables.push(tireGeo, rimGeo, discGeo, hubGeo, bandGeo);
    const wheel = new THREE.Mesh(tireGeo, tireMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.add(new THREE.Mesh(rimGeo, rimMat));
    // wheel-cover face + yellow sidewall band on each side (tire axis = local Y)
    for (const sgn of [1, -1]) {
      const disc = new THREE.Mesh(discGeo, rimMat);
      disc.position.y = sgn * (w / 2 + 0.005);
      disc.rotation.x = sgn < 0 ? Math.PI / 2 : -Math.PI / 2;
      wheel.add(disc);
      const band = new THREE.Mesh(bandGeo, bandMat);
      band.position.y = sgn * hw; // flush on the flat sidewall face (polygonOffset handles z-fight)
      band.rotation.x = sgn < 0 ? Math.PI / 2 : -Math.PI / 2; // lie flat on the face, normal pointing outward
      wheel.add(band);
    }
    wheel.add(new THREE.Mesh(hubGeo, hubMat)); // accent locking nut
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
  wheelAt(-0.78, 1.5, 0.38, 0.4, true);
  wheelAt(0.78, 1.5, 0.38, 0.4, true);
  wheelAt(-0.82, -1.45, 0.4, 0.52, false);
  wheelAt(0.82, -1.45, 0.4, 0.52, false);

  // slim suspension wishbones linking the wheels to the body
  const armGeo = new THREE.BoxGeometry(0.5, 0.025, 0.07);
  disposables.push(armGeo);
  for (const [x, z] of [
    [-0.5, 1.5],
    [0.5, 1.5],
    [-0.5, -1.45],
    [0.5, -1.45],
  ] as const) {
    const arm = new THREE.Mesh(armGeo, carbonMat);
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
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}

/**
 * Sweep smooth superellipse cross-sections along Z into a fuselage with
 * averaged normals — reads as sculpted bodywork, not boxes. Teardrop profile:
 * rounded top, flatter wider bottom.
 */
function loftBody(
  stations: Station[],
  mat: THREE.Material,
  disposables: { dispose(): void }[],
): THREE.Mesh {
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
  disposables.push(geo);
  return new THREE.Mesh(geo, mat);
}

/** a contrasting livery accent: white on a dark car, near-black on a light one */
function accentColor(c: THREE.Color): number {
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return lum < 0.5 ? 0xf0f0f4 : 0x18181e;
}

/**
 * Tire surface: dark rubber with circumferential grooves across the tread band
 * + a faint shoulder sheen, so the tire reads as a real tire instead of a flat
 * black ring. u wraps around the circumference, v runs across the profile.
 */
function makeTireTexture(): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = 64;
  cv.height = 128;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = "#15151a";
  ctx.fillRect(0, 0, 64, 128);
  // rubber speckle
  let seed = 321;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let k = 0; k < 500; k++) {
    const v = 18 + rand() * 18;
    ctx.fillStyle = `rgba(${v},${v},${v + 2},0.5)`;
    ctx.fillRect(rand() * 64, rand() * 128, 1, 1);
  }
  // faint sheen just inboard of each shoulder (v ≈ 0.31 / 0.69)
  ctx.fillStyle = "rgba(120,120,132,0.10)";
  ctx.fillRect(0, 40, 64, 3);
  ctx.fillRect(0, 85, 64, 3);
  // circumferential grooves across the tread crown (constant in u → run around)
  ctx.fillStyle = "#070709";
  for (const gy of [52, 64, 76]) ctx.fillRect(0, gy, 64, 2);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/** machined-turbine face for the aero wheel cover (radial vanes + hub), sRGB */
function makeTurbineTexture(): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 128;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = "#2c2f35";
  ctx.fillRect(0, 0, 128, 128);
  ctx.translate(64, 64);
  ctx.fillStyle = "#4a4e57";
  for (let i = 0; i < 14; i++) {
    ctx.rotate((Math.PI * 2) / 14);
    ctx.beginPath();
    ctx.moveTo(11, 0);
    ctx.lineTo(58, -7);
    ctx.lineTo(58, 7);
    ctx.closePath();
    ctx.fill();
  }
  ctx.lineWidth = 6;
  ctx.strokeStyle = "#23262b";
  ctx.beginPath();
  ctx.arc(0, 0, 59, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#191b1f";
  ctx.beginPath();
  ctx.arc(0, 0, 13, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
