import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { download, tex } from './assets';

/** direction towards the sun; matches the sun the sky was rendered with */
export const SUN = new THREE.Vector3(0.55, 0, 0.835).normalize().multiplyScalar(Math.cos(0.541)).setY(Math.sin(0.541));
export const SUN_COLOR = new THREE.Color(1, 0.885, 0.735);
/** strength of the sun lamp */
export const SUN_POWER = 7.5;
export const HAZE = new THREE.Color(0.6, 0.7, 0.8);

async function loadHdr(file: string) {
  const url = URL.createObjectURL(await (await download(file)).blob());
  try {
    return await new HDRLoader().loadAsync(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}
export async function buildSky(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
  const [map, hdr] = await Promise.all([tex('tex/sky.webp', { aniso: 1 }), loadHdr('tex/env.hdr')]);
  map.wrapS = THREE.RepeatWrapping;
  map.generateMipmaps = false;
  map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromEquirectangular(hdr).texture;
  pm.dispose();
  hdr.dispose();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    uniforms: { map: { value: map }, sun: { value: SUN }, haze: { value: HAZE } },
    vertexShader: `varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 sun, haze; varying vec3 d;
      void main(){ vec3 n = normalize(d); float el = asin(clamp(n.y, -1.0, 1.0));
        float u = 0.5 + atan(n.x, -n.z) / 6.2831853;
        vec3 c = textureLod(map, vec2(u, 1.0 - clamp(el / 1.5707963, 0.002, 0.998)), 0.0).rgb; c = c * c * 4.0;
        c = mix(haze, c, smoothstep(-0.005, 0.07, n.y));
        float s = max(dot(n, sun), 0.0);
        c += vec3(1.0, 0.85, 0.62) * (pow(s, 1800.0) * 14.0 + pow(s, 120.0) * 0.35 + pow(s, 14.0) * 0.10);
        gl_FragColor = vec4(c, 1.0); }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
  m.frustumCulled = false;
  m.renderOrder = 1000;
  scene.add(m);
}

/** the sun lamp with one crisp shadow map that slides along with the action */
export class Sun {
  readonly light = new THREE.DirectionalLight(SUN_COLOR, SUN_POWER);
  private half: number;
  private size: number;
  private X = new THREE.Vector3();
  private Y = new THREE.Vector3();
  private centre = new THREE.Vector3();
  private view = new THREE.Vector3();
  constructor(scene: THREE.Scene, size: number, half: number) {
    this.half = half;
    this.size = size;
    const l = this.light,
      s = l.shadow;
    l.castShadow = size > 0;
    if (size) s.mapSize.set(size, size);
    const c = s.camera;
    c.left = c.bottom = -half;
    c.right = c.top = half;
    c.near = 10;
    c.far = 700;
    s.bias = -0.00025;
    s.normalBias = 0.035;
    s.radius = 2.2;
    this.X.crossVectors(new THREE.Vector3(0, 1, 0), SUN).normalize();
    this.Y.crossVectors(SUN, this.X).normalize();
    scene.add(l, l.target);
  }
  /** centre the shadow on the car, or ahead of it when a driving camera is given; snapped to texels so edges do not crawl */
  follow(car: { x: number; y: number; z: number }, ahead: THREE.Camera | null) {
    const p = this.centre.set(car.x, car.y, car.z);
    if (ahead) p.addScaledVector(ahead.getWorldDirection(this.view), this.half * 0.55);
    const t = (2 * this.half) / (this.size || 1024);
    const a = Math.round(p.dot(this.X) / t) * t,
      b = Math.round(p.dot(this.Y) / t) * t,
      c = p.dot(SUN);
    this.light.target.position
      .set(0, 0, 0)
      .addScaledVector(this.X, a)
      .addScaledVector(this.Y, b)
      .addScaledVector(SUN, c);
    this.light.position.copy(this.light.target.position).addScaledVector(SUN, 350);
    this.light.target.updateMatrixWorld();
  }
}
