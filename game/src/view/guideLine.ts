import * as THREE from 'three';
import type { Car } from '../sim/car';
import { advise } from '../sim/guide';
import type { Line } from '../sim/line';
import { DS, type Track } from '../sim/track';

/** points drawn ahead of the car */
const POINTS = 190;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

const VERTEX = /* glsl */ `
  attribute vec4 c; attribute vec2 s; varying vec4 v; varying vec2 q;
  void main(){ v = c; q = s; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
// arrow heads pointing the way, with a dark rim so they stand out on pale asphalt too; far away they merge into a solid band
const FRAGMENT = /* glsl */ `
  varying vec4 v; varying vec2 q;
  void main(){
    float x = abs(q.x), y = q.y / 4.0 + x * 0.22, w = fwidth(y), d = fract(y), a = max(0.02, w), far = smoothstep(0.18, 0.5, w);
    float body = smoothstep(0.0, a, d - 0.05) * (1.0 - smoothstep(0.0, a, d - 0.72)); body = mix(body, 0.85, far);
    float fx = max(0.03, fwidth(x)), fill = body * (1.0 - smoothstep(0.80 - fx, 0.80, x));
    float rim = smoothstep(0.0, a, d) * (1.0 - smoothstep(0.0, a, d - 0.80)); rim = mix(rim, 1.0, far) * (1.0 - smoothstep(1.0 - fx, 1.0, x));
    gl_FragColor = vec4(v.rgb * fill, v.a * max(fill * 0.94, rim * 0.5)); }`;

/** The racing line painted on the road. Green: full throttle, yellow: lift, red: brake.
 *  The near edge of the red part is the braking point. */
export class GuideLine {
  readonly mesh: THREE.Mesh;
  private readonly position = GuideLine.attribute(3);
  private readonly colour = GuideLine.attribute(4);
  private readonly place = GuideLine.attribute(2);
  private readonly advice = new Uint8Array(POINTS + 3);
  /** the colour each point of the track shows now: it belongs to the road, so it does not swim with the car */
  private readonly shade: Float32Array;
  private readonly shownAt: Float64Array;

  constructor(
    private readonly track: Track,
    private readonly line: Line,
    private readonly safeSpeed: Float64Array,
  ) {
    this.shade = new Float32Array(track.n);
    this.shownAt = new Float64Array(track.n).fill(-1e9);
    const g = new THREE.BufferGeometry(),
      index: number[] = [];
    for (let i = 0; i < POINTS; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    g.setAttribute('position', this.position);
    g.setAttribute('c', this.colour);
    g.setAttribute('s', this.place);
    g.setIndex(index);
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
  }
  /** two vertices per point */
  private static attribute(size: number) {
    const a = new THREE.BufferAttribute(new Float32Array((POINTS + 1) * 2 * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    return a;
  }

  update(car: Car, brakingOnly: boolean, now: number) {
    const t = this.track,
      from = car.near.i;
    advise(t, this.safeSpeed, from, car.speed, this.advice);
    for (let j = 0; j <= POINTS; j++) {
      const i = t.at(from + 2 + j),
        want = this.advice[j + 2],
        gap = (now - this.shownAt[i]) / 1000;
      this.shade[i] = gap > 0.3 ? want : this.shade[i] + (want - this.shade[i]) * (1 - Math.exp(-gap * 16));
      this.shownAt[i] = now;
      const h = this.shade[i],
        yellow = clamp01(h),
        red = clamp01(h - 1),
        fade = Math.min(1, j / 3) * Math.min(1, (POINTS - j) / 60),
        alpha = fade * (brakingOnly ? clamp01(h * 1.6 - 0.3) : 1),
        half = 0.46 + Math.min(0.55, j * 0.0055); // a little wider far away, where it would shrink to a hair
      for (let s = 0; s < 2; s++) {
        const lat = this.line.lat[i] + (s ? half : -half),
          k = j * 2 + s;
        this.position.setXYZ(k, t.x[i] + t.tz[i] * lat, t.height(i, 0, lat) + 0.035, t.z[i] - t.tx[i] * lat);
        this.place.setXY(k, s ? 1 : -1, i * DS);
        this.colour.setXYZW(
          k,
          0.02 + 1.75 * yellow + 0.35 * red,
          1.25 - 0.15 * yellow - 1.06 * red,
          0.22 * (1 - yellow) + 0.02,
          alpha,
        );
      }
    }
    this.position.needsUpdate = this.colour.needsUpdate = this.place.needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
