import * as THREE from 'three';
import { glb, tex } from './assets';
import type { Team } from '../data/teams';

export const WHEEL_R = 0.36;
/** invisible stand-in: light models cast the shadows of the detailed ones */
const CASTER = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
/** wheel centres in car space (x left, z forward): FL FR RL RR */
export const CORNERS = [
  [0.845, 1.71],
  [-0.845, 1.71],
  [0.795, -1.344],
  [-0.795, -1.344],
] as const;
export const COMPOUND = { soft: 0xe02020, medium: 0xf2c200, hard: 0xe8e8e8 };

export interface CarLib {
  m: Map<string, THREE.Mesh>;
  car: THREE.Texture[];
  wheel: THREE.Texture[];
  livery: THREE.Texture[];
  detail: THREE.Texture;
}
let lib: Promise<CarLib> | null = null;
export function loadCar(): Promise<CarLib> {
  return (lib ??= (async () => {
    const d = 'models/';
    const [m, car, wheel, livery, detail] = await Promise.all([
      glb(d + 'car.glb'),
      Promise.all([tex(d + 'car_albedo.webp', { srgb: true }), tex(d + 'car_orm.webp'), tex(d + 'car_normal.webp')]),
      Promise.all([
        tex(d + 'wheel_albedo.webp', { srgb: true }),
        tex(d + 'wheel_orm.webp'),
        tex(d + 'wheel_normal.webp'),
      ]),
      Promise.all([1, 2, 3].map((i) => tex(d + `livery_${i}.webp`))),
      tex(d + 'detail.webp', { repeat: true, aniso: 16 }),
    ]);
    return { m, car, wheel, livery, detail };
  })());
}

function bodyMaterial(l: CarLib, t: Team) {
  const m = new THREE.MeshPhysicalMaterial({
    map: l.car[0],
    aoMap: l.car[1],
    roughnessMap: l.car[1],
    metalnessMap: l.car[1],
    normalMap: l.car[2],
    roughness: 1,
    metalness: 1,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1,
  });
  const u = {
    mask: { value: l.livery[t.livery - 1] },
    cA: { value: new THREE.Color(t.main) },
    cB: { value: new THREE.Color(t.second) },
    cC: { value: new THREE.Color(t.accent) },
    cD: { value: new THREE.Color(t.logo) },
    detailMap: { value: l.detail },
  };
  m.userData.u = u;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform sampler2D mask, detailMap; uniform vec3 cA, cB, cC, cD; float paintW, weaveW; vec4 dt;',
      )
      .replace(
        '#include <map_fragment>',
        `vec4 base = texture2D(map, vMapUv); vec3 w = texture2D(mask, vMapUv).rgb; w = clamp((w - 0.06) / 0.88, 0.0, 1.0);
        vec3 pc = mix(cA, cB, w.r); pc = mix(pc, cC, w.g); pc = mix(pc, cD, w.b); paintW = base.a; weaveW = texture2D(normalMap, vMapUv).b;
        dt = texture2D(detailMap, vMapUv * 215.0); float fade = clamp(1.4 - length(fwidth(vMapUv)) * 5200.0, 0.0, 1.0); weaveW *= fade; // 4 cm weave tile
        diffuseColor.rgb = base.rgb * mix(vec3(1.0), pc, base.a) * mix(1.0, 0.35 + 1.5 * dt.b, weaveW);`,
      )
      // blue of the normal map marks bare carbon, so z is rebuilt from x and y
      .replace(
        '#include <normal_fragment_maps>',
        `vec2 nxy = texture2D(normalMap, vNormalMapUv).xy * 2.0 - 1.0; nxy *= normalScale * 1.5; vec3 smoothN = normal;
        float e = 0.0011; vec4 dl = texture2D(detailMap, vMapUv * 60.0); vec2 rip = vec2(texture2D(detailMap, vMapUv * 60.0 + vec2(0.004, 0.0)).a, texture2D(detailMap, vMapUv * 60.0 + vec2(0.0, 0.004)).a) - dl.a;
        nxy += (dt.xy * 2.0 - 1.0) * 0.55 * weaveW + rip * 0.22 * paintW;
        normal = normalize(tbn * vec3(nxy, sqrt(max(0.05, 1.0 - dot(nxy, nxy)))));`,
      )
      .replace(
        '#include <clearcoat_normal_fragment_begin>',
        `vec3 clearcoatNormal = normalize(tbn * vec3(nxy * 0.55 - (dt.xy * 2.0 - 1.0) * 0.3 * weaveW, 1.0));`,
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
        material.clearcoat *= mix(0.35 * weaveW, clamp(1.15 - roughnessFactor * 0.9, 0.0, 1.0), paintW);
        material.clearcoatRoughness = min(1.0, material.clearcoatRoughness + max(0.0, roughnessFactor - 0.32) * 0.8);`,
      );
  };
  m.customProgramCacheKey = () => 'carbody';
  return m;
}
const wheelMats = new Map<number, THREE.MeshStandardMaterial>();
function wheelMaterial(l: CarLib, colour: number) {
  let m = wheelMats.get(colour);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      map: l.wheel[0],
      aoMap: l.wheel[1],
      roughnessMap: l.wheel[1],
      metalnessMap: l.wheel[1],
      normalMap: l.wheel[2],
      roughness: 1,
      metalness: 1,
    });
    const c = { value: new THREE.Color(colour) };
    m.onBeforeCompile = (s) => {
      s.uniforms.cB = c;
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 cB;')
        .replace(
          '#include <map_fragment>',
          'vec4 base = texture2D(map, vMapUv); diffuseColor.rgb = mix(base.rgb, cB, base.a);',
        );
    };
    m.customProgramCacheKey = () => 'carwheel';
    wheelMats.set(colour, m);
  }
  return m;
}

const GHOST = new THREE.MeshBasicMaterial({
  color: new THREE.Color(0.55, 0.85, 1.25),
  transparent: true,
  opacity: 0.36,
  depthWrite: false,
});
/** one car on screen; the game writes the pose, this moves the parts */
export class CarView {
  readonly root = new THREE.Group();
  readonly chassis = new THREE.Group();
  private corners: { g: THREE.Group; steer: THREE.Group; spin: THREE.Object3D[]; side: number }[] = [];
  private flap!: THREE.Mesh;
  private wheelRim!: THREE.Mesh;
  private hi: THREE.Object3D[] = [];
  private lo: THREE.Object3D[] = [];
  private mat!: THREE.MeshPhysicalMaterial;
  private rainLight: THREE.Mesh;
  private far = false;
  constructor(l: CarLib, team: Team, compound = COMPOUND.medium) {
    this.mat = bodyMaterial(l, team);
    const wm = wheelMaterial(l, compound);
    const mk = (n: string, mat: THREE.Material, detail: 0 | 1 | 2 = 0) => {
      const s = l.m.get(n);
      if (!s) throw new Error('car.glb has no ' + n);
      const o = new THREE.Mesh(s.geometry, mat);
      o.receiveShadow = true;
      o.castShadow = detail === 0;
      if (detail === 2) {
        const c = new THREE.Mesh(s.geometry, CASTER);
        c.castShadow = true;
        c.renderOrder = -5;
        o.userData.caster = c;
      }
      if (detail === 1) this.hi.push(o);
      if (detail === 2) {
        this.lo.push(o);
        o.visible = false;
      }
      return o;
    };
    const bl = mk('body_lod', this.mat, 2);
    this.chassis.add(mk('body', this.mat, 1), bl, bl.userData.caster as THREE.Mesh);
    this.flap = mk('drs_flap', this.mat);
    this.flap.position.copy(l.m.get('drs_flap')!.position);
    this.wheelRim = mk('steering_wheel', this.mat, 1);
    this.wheelRim.position.copy(l.m.get('steering_wheel')!.position);
    this.chassis.add(this.flap, this.wheelRim);
    this.rainLight = new THREE.Mesh(
      new THREE.PlaneGeometry(0.062, 0.062),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 0.15, 0.1) }),
    );
    this.rainLight.position.set(0, 0.325, -2.1);
    this.rainLight.rotation.y = Math.PI;
    this.rainLight.visible = false;
    this.chassis.add(this.rainLight);
    CORNERS.forEach(([x, z], i) => {
      const side = Math.sign(x),
        f = i < 2,
        g = new THREE.Group(),
        steer = new THREE.Group();
      g.position.set(x, WHEEL_R, z);
      g.add(steer);
      const a = mk(f ? 'wheel_front' : 'wheel_rear', wm, 1),
        b = mk(f ? 'wheel_front_lod' : 'wheel_rear_lod', wm, 2);
      const holder = new THREE.Group();
      if (side < 0) holder.rotation.y = Math.PI;
      const wc = b.userData.caster as THREE.Mesh;
      holder.add(a, b, wc);
      steer.add(holder);
      const up = mk(f ? 'upright_front' : 'upright_rear', this.mat);
      up.scale.x = side;
      steer.add(up);
      this.corners.push({ g, steer, spin: [a, b, wc], side });
      this.root.add(g);
    });
    this.root.add(this.chassis);
  }
  /** travel: wheel height offsets relative to the body origin plane, metres */
  setWheels(steer: number, angles: ArrayLike<number>, travel: ArrayLike<number>) {
    this.corners.forEach((c, i) => {
      c.g.position.y = WHEEL_R + travel[i];
      if (i < 2) c.steer.rotation.y = steer;
      for (const s of c.spin) s.rotation.x = angles[i] * c.side;
    });
    this.wheelRim.rotation.set(-0.42, 0, 0);
    this.wheelRim.rotateY(0);
    this.wheelRim.rotateZ(-steer * 5.5);
  }
  setBody(heave: number, pitch: number, roll: number) {
    this.chassis.position.y = heave;
    this.chassis.rotation.set(pitch, 0, roll);
  }
  setDrs(open: number) {
    this.flap.rotation.x = -0.62 * open;
  }
  setRain(on: boolean) {
    this.rainLight.visible = on;
  }
  setDetail(far: boolean) {
    if (far === this.far) return;
    this.far = far;
    for (const o of this.hi) o.visible = !far;
    for (const o of this.lo) o.visible = far;
  }
  /** turn into the see-through car of a past lap */
  ghost() {
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = m.receiveShadow = false;
      if (m.material === CASTER) m.visible = false;
      else m.material = GHOST;
    });
    return this;
  }
  /** models and textures are shared between cars and stay */
  dispose() {
    this.mat.dispose();
    this.rainLight.geometry.dispose();
    (this.rainLight.material as THREE.Material).dispose();
  }
}
